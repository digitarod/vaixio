import express from "express";
import type { Server } from "node:http";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Router } from "../../core/router/index.js";

vi.mock("./auth-service.js", () => ({
  resolveSession: vi.fn(async (id: string) => (id === "good" ? { id: "u1", customerId: "c1", email: "a@example.com" } : undefined)),
}));

const { mountDashboardTools } = await import("./tool-routes.js");

const handleToolCall = vi.fn();
const getCatalogFor = vi.fn();
const router = { handleToolCall, getCatalogFor } as unknown as Router;

describe("dashboard tool routes", () => {
  let server: Server;
  let baseUrl: string;

  beforeAll(async () => {
    const app = express();
    app.use(express.json());
    mountDashboardTools(app, router, async (id) => (id === "c1" ? "acme" : undefined));
    await new Promise<void>((resolve) => {
      server = app.listen(0, () => resolve());
    });
    const address = server.address();
    if (address && typeof address === "object") baseUrl = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  beforeEach(() => {
    handleToolCall.mockReset();
    getCatalogFor.mockReset();
  });

  const post = (tool: string, body: unknown, cookie = "dashboard_session=good") =>
    fetch(`${baseUrl}/dashboard-api/tools/${tool}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify(body),
    });

  it("requires a dashboard session", async () => {
    const res = await post("tiktok.post.create", {}, "dashboard_session=bad");
    expect(res.status).toBe(401);
    expect(handleToolCall).not.toHaveBeenCalled();
  });

  it("lists only dashboard tools that the customer is allowed to use", async () => {
    getCatalogFor.mockResolvedValue(
      ["tiktok.post.create", "vaixio.post.schedule", "vaixio.replay", "google_business_profile.review.reply"].map((name) => ({ definition: { name } })),
    );
    const res = await fetch(`${baseUrl}/dashboard-api/tools`, { headers: { Cookie: "dashboard_session=good" } });
    expect(await res.json()).toEqual({ tools: ["tiktok.post.create", "vaixio.post.schedule"] });
    expect(getCatalogFor).toHaveBeenCalledWith("acme");
  });

  it("runs the tool through the router as the session's customer", async () => {
    handleToolCall.mockResolvedValue({ ok: true, data: { dry_run: true } });
    const res = await post("tiktok.post.create", { mode: "inbox", dry_run: true });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, data: { dry_run: true } });
    expect(handleToolCall).toHaveBeenCalledWith(
      expect.objectContaining({ toolName: "tiktok.post.create", customer: "acme", args: { mode: "inbox", dry_run: true } }),
    );
  });

  it("refuses tools outside the dashboard allow-list without calling the router", async () => {
    const res = await post("vaixio.replay", {});
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "TOOL_NOT_AVAILABLE" });
    expect(handleToolCall).not.toHaveBeenCalled();
  });

  it("maps taxonomy errors to HTTP status with message and hint", async () => {
    handleToolCall.mockResolvedValue({
      ok: false,
      error: { code: "NOT_ALLOWED", message: "private only", retriable: false, hint: "非公開にしてください" },
    });
    const res = await post("tiktok.post.create", { dry_run: false });
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: "NOT_ALLOWED", message: "private only", hint: "非公開にしてください" });
  });
});
