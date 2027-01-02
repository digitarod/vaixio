import { describe, expect, it } from "vitest";
import { loadConnectors } from "../core/registry/index.js";
import { Router } from "../core/router/index.js";
import { generateTraceId } from "../core/telemetry/trace.js";

async function buildRouter(): Promise<Router> {
  return new Router(await loadConnectors());
}

describe("Router.handleToolCall", () => {
  it("executes vaixio.health for the admin customer", async () => {
    const router = await buildRouter();
    const result = await router.handleToolCall({
      toolName: "vaixio.health",
      args: {},
      customer: "admin",
      traceId: generateTraceId(),
    });
    expect(result.ok).toBe(true);
  });

  it("rejects tools outside allowed_tools with NOT_ALLOWED (§5: 存在ごと隠す)", async () => {
    const router = await buildRouter();
    const result = await router.handleToolCall({
      toolName: "line.message.send",
      args: {},
      customer: "admin",
      traceId: generateTraceId(),
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("NOT_ALLOWED");
  });

  it("rejects an unknown customer with NOT_ALLOWED", async () => {
    const router = await buildRouter();
    const result = await router.handleToolCall({
      toolName: "vaixio.health",
      args: {},
      customer: "no-such-customer",
      traceId: generateTraceId(),
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("NOT_ALLOWED");
  });

  it("validates args against inputSchema and returns INVALID_INPUT (§8.4)", async () => {
    const router = await buildRouter();
    const result = await router.handleToolCall({
      toolName: "vaixio.trace.get",
      args: {}, // trace_id required
      customer: "admin",
      traceId: generateTraceId(),
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("INVALID_INPUT");
  });

  it("internal のツールは一覧に出ず、外からは呼べない（specs/line-reservation.md §6）", async () => {
    const router = await buildRouter();
    const customer = "sample-salon";
    const names = (await router.getCatalogFor(customer)).map((e) => e.definition.name);
    expect(names).toContain("line.message.send");
    expect(names.filter((n) => n.startsWith("google_calendar."))).toEqual([]);
    const call = (allowInternal?: boolean) =>
      router.handleToolCall({ toolName: "google_calendar.event.delete", args: { event_id: "abcde" }, customer, traceId: generateTraceId(), forceDryRun: true, allowInternal });
    expect(await call()).toMatchObject({ ok: false, error: { code: "NOT_ALLOWED" } });
    expect(await call(true)).toMatchObject({ ok: true, data: { dry_run: true } });
  });

  it("定期的な確認(background)の失敗では、ほかのお店の呼び出しを止めない", async () => {
    const connector = {
      platform: "fake_background",
      manifest: { platform: "fake_background", version: "1", auth: { type: "none" }, tools: [{ name: "vaixio.health", description: "", inputSchema: { type: "object" }, destructive: false }] },
      instance: {
        invoke: async () => ({ ok: false as const, error: { code: "AUTH_EXPIRED" as const, message: "x", retriable: false, hint: "x" } }),
        healthCheck: async () => ({ platform: "fake_background", healthy: true }),
      },
    };
    const call = (background: boolean) => {
      const entry = connector.manifest.tools[0];
      const router = new Router([]);
      // 顧客の許可リストにある名前で、失敗するコネクタを登録する
      (router as unknown as { catalogIndex: Map<string, unknown> }).catalogIndex.set(entry.name, { platform: connector.platform, definition: entry, invoke: connector.instance.invoke });
      return router.handleToolCall({ toolName: entry.name, args: {}, customer: "admin", traceId: generateTraceId(), background });
    };
    for (let i = 0; i < 6; i++) expect(await call(true)).toMatchObject({ error: { code: "AUTH_EXPIRED" } });
    for (let i = 0; i < 5; i++) await call(false);
    expect(await call(false)).toMatchObject({ error: { code: "UPSTREAM_DOWN" } });
  });
});
