import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { closeDb } from "../../core/db/client.js";
import * as repo from "../../core/db/repositories/ai-answer.js";
import { type CustomerRecord, upsertCustomer } from "../../core/db/repositories/customers.js";
import { addLineDestination } from "../../core/db/repositories/line-destinations.js";

const TOOLS = ["ai_writer.answer.suggest", "google_sheets.sheet.read", "line.message.send", "line.message.reply"];
const NOTION = ["notion.source.list", "notion.source.get", "notion.row.query", "notion.row.save"];
const state = vi.hoisted(() => ({ tools: [] as string[], customerId: "", line: true }));
vi.mock("../../core/registry/customer-config.js", () => ({
  loadCustomerConfig: async (customer: string) => ({ customer, display_name: "テスト店", allowed_tools: state.tools, confirm_policy: { destructive: "dry_run_first" }, audit: false }),
}));
vi.mock("../../core/registry/line-connection.js", () => ({
  loadLineConnection: async () => (state.line ? { managedBy: "dashboard" } : undefined),
  resolveLineAccessToken: async () => "line-token",
}));
vi.mock("../../core/auth-vault/token-store.js", () => ({
  getOAuthToken: async (_c: string, platform: string) => (platform === "notion" ? { accessToken: "a", accountId: "w" } : undefined),
  saveOAuthToken: async () => undefined,
}));
vi.mock("./session.js", () => ({
  requireAuth: (req: { dashboardUser?: unknown }, _res: unknown, next: () => void) => {
    req.dashboardUser = { customerId: state.customerId };
    next();
  },
}));
const { loadConnectors } = await import("../../core/registry/index.js");
const { Router } = await import("../../core/router/index.js");
const { flightRecorder } = await import("../../core/telemetry/flight-recorder.js");
const { mountDashboardAnswer } = await import("./answer-routes.js");

const realFetch = globalThis.fetch;
const SHEET_URL = `https://docs.google.com/spreadsheets/d/${"a".repeat(44)}/edit#gid=0`;
const TABLE = "11111111-1111-1111-1111-111111111111";
const title = (text: string) => [{ plain_text: text }];
const options = { tone: "polite", notifyStaff: true, qa: [{ question: "秘密の駐車場は？", answer: "2台" }] };
const runIfDb = process.env.DATABASE_URL ? describe : describe.skip;

/** 画面のAPI・DB・Router・コネクタを通し、Google・Notion・Claudeだけを模擬にする。 */
runIfDb("自動応答の設定画面のAPI", () => {
  let customer: CustomerRecord;
  let server: Server;
  let shared: boolean;
  let n = 0;
  const prompts: string[] = [];

  beforeAll(async () => {
    const app = express().use(express.json());
    mountDashboardAnswer(app, new Router(await loadConnectors()));
    server = app.listen(0);
    vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url.startsWith("https://docs.google.com")) {
        return shared ? new Response("質問,答え\nWi-Fiは？,あります", { headers: { "content-type": "text/csv" } }) : new Response("", { status: 401 });
      }
      if (url.includes("api.notion.com")) {
        if (url.includes("/query")) return Response.json({ results: [{ id: TABLE, properties: { 項目: { type: "title", title: title("定休日") }, 内容: { type: "rich_text", rich_text: title("水曜") } } }], has_more: false });
        return Response.json({ id: TABLE, title: title("お店の情報"), properties: { 項目: { id: "title", type: "title", title: {} }, 内容: { id: "c", type: "rich_text", rich_text: {} }, 日付: { id: "d", type: "date", date: {} } } });
      }
      prompts.push(String(init?.body));
      const text = JSON.stringify({ kind: "answer", answer: "2台とめられます。" });
      return Response.json({ id: "m", type: "message", role: "assistant", model: "x", stop_reason: "end_turn", content: [{ type: "text", text }], usage: { input_tokens: 1, output_tokens: 1 } });
    });
  });
  beforeEach(async () => {
    customer = await upsertCustomer(`test-answer-api-${Date.now()}-${n++}`);
    Object.assign(state, { customerId: customer.id, tools: [...TOOLS, ...NOTION], line: true });
    vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
    shared = true;
  });
  afterAll(async () => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    server.close();
    for (const source of await repo.listAnswerSources(customer.id)) await repo.deleteAnswerSource(customer.id, source.id);
    await closeDb();
  });

  async function api(method: string, path = "", body?: unknown) {
    const res = await realFetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/dashboard-api/ai-answer${path}`, {
      method,
      headers: { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return { status: res.status, body: (await res.json()) as any };
  }
  const put = (enabled: boolean, extra = {}) => api("PUT", "", { enabled, options, ...extra });

  it("足りないものがある間は始められず、そろえば始められる", async () => {
    expect((await api("GET")).body).toMatchObject({ enabled: false, lineConnected: true, aiReady: true, chars: 0, notion: { connected: true }, usage: { today: 0, maxToday: 100, maxMonth: 1000 } });
    expect(await api("PUT", "", { enabled: true, options: { ...options, qa: [] } })).toMatchObject({ status: 409, body: { message: expect.stringContaining("資料を登録") } });
    state.line = false;
    expect(await put(true)).toMatchObject({ status: 409, body: { message: expect.stringContaining("LINE設定") } });
    state.line = true;
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    expect(await put(true)).toMatchObject({ status: 409, body: { message: expect.stringContaining("AIの準備") } });
    vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
    await addLineDestination(customer.id, { name: "別のサービス", url: "https://example.com/hook", kinds: ["message"], includeStaff: false, enabled: true });
    expect(await put(true)).toMatchObject({ status: 409, body: { message: expect.stringContaining("転送") } });
    expect(await put(true, { forwardingChecked: true })).toMatchObject({ status: 200, body: { enabled: true, forwarding: true } });
    // 動いている間の変更では、もう一度は聞かない
    expect((await put(true)).status).toBe(200);
  });

  it("スプレッドシートとNotionの表を読み込み、AIに渡す内容を見せる", async () => {
    expect(await api("POST", "/sources", { config: { kind: "sheet", url: SHEET_URL } })).toMatchObject({ status: 200, body: { sources: [{ kind: "sheet", url: SHEET_URL, content: "- 質問: Wi-Fiは？ / 答え: あります", error: null }] } });
    expect((await api("GET", `/notion/sources/${TABLE}`)).body).toEqual({ id: TABLE, name: "お店の情報", columns: [{ id: "title", name: "項目" }, { id: "c", name: "内容" }] });
    const both = await api("POST", "/sources", { config: { kind: "notion", sourceId: TABLE, columnIds: ["title", "c"] } });
    const notion = both.body.sources.find((s: { kind: string }) => s.kind === "notion");
    expect(notion).toMatchObject({ name: "お店の情報", content: "- 項目: 定休日 / 内容: 水曜" });
    expect(await api("POST", "/sources", { config: { kind: "sheet", url: SHEET_URL } })).toMatchObject({ status: 409, body: { message: expect.stringContaining("2つまで") } });
    shared = false;
    const failed = (await api("POST", "/sources/sync")).body.sources.find((s: { kind: string }) => s.kind === "sheet");
    expect(failed).toMatchObject({ content: "- 質問: Wi-Fiは？ / 答え: あります", error: expect.stringContaining("リンクを知っている全員") });
    expect((await api("DELETE", `/sources/${notion.id}`)).body.sources).toHaveLength(1);
  });

  it("共有されていないシートと、列の違う表は登録しない", async () => {
    shared = false;
    expect(await api("POST", "/sources", { config: { kind: "sheet", url: SHEET_URL } })).toMatchObject({ status: 409, body: { message: expect.stringContaining("リンクを知っている全員") } });
    expect(await api("POST", "/sources", { config: { kind: "notion", sourceId: TABLE, columnIds: ["d"] } })).toMatchObject({ status: 409 });
    expect((await api("GET")).body.sources).toEqual([]);
  });

  it("試した質問と答えを返し、回数に数え、実行履歴に中身を残さない", async () => {
    await put(false);
    const tried = await api("POST", "/try", { question: "秘密の駐車場はありますか" });
    expect(tried).toMatchObject({ status: 200, body: { kind: "answer", message: expect.stringMatching(/^2台とめられます。/) } });
    expect(prompts.at(-1)).toContain("秘密の駐車場はありますか");
    expect((await api("GET")).body.usage).toMatchObject({ today: 1, month: 1 });
    const recorded = JSON.stringify([...(flightRecorder as unknown as { byTraceId: Map<string, unknown> }).byTraceId.values()]);
    expect(recorded).not.toContain("秘密の駐車場");
  });

  it("引き継いだ質問を1件ずつ消せて、ほかのお店のものには触れない", async () => {
    await repo.addUnanswered(customer.id, "ペットは？");
    const other = await upsertCustomer(`test-answer-other-${Date.now()}`);
    await repo.addUnanswered(other.id, "ほかのお店");
    const [foreign] = await repo.listUnanswered(other.id);
    expect((await api("DELETE", `/questions/${foreign.id}`)).body.questions).toHaveLength(1);
    expect(await repo.listUnanswered(other.id)).toHaveLength(1);
    const [own] = (await api("GET")).body.questions;
    expect((await api("DELETE", `/questions/${own.id}`)).body.questions).toEqual([]);
    expect((await api("DELETE", "/questions/x")).status).toBe(400);
  });

  it("契約に含まれないお店は使えない", async () => {
    state.tools = TOOLS.slice(1);
    expect(await api("GET")).toMatchObject({ status: 403, body: { error: "NOT_ALLOWED" } });
    state.tools = TOOLS;
    expect((await api("GET")).body.notion).toBeNull();
    expect((await api("GET", "/notion/sources")).status).toBe(403);
  });
});
