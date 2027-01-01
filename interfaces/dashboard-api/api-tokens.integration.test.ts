import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { eq } from "drizzle-orm";
import express from "express";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { closeDb, getDb } from "../../core/db/client.js";
import * as repo from "../../core/db/repositories/api-tokens.js";
import { type CustomerRecord, upsertCustomer } from "../../core/db/repositories/customers.js";
import { apiTokens } from "../../core/db/schema.js";
import type { Router } from "../../core/router/index.js";

const suspended = new Set<string>();
vi.mock("../../core/registry/customer-config.js", () => ({
  loadCustomerConfig: async (slug: string) => (suspended.has(slug) ? undefined : { customer: slug, allowed_tools: [] }),
}));
const logged: Array<{ phase: string; message?: string }> = [];
vi.mock("../../core/telemetry/logger.js", () => ({ log: async (entry: { phase: string }) => void logged.push(entry) }));
let sessionCustomerId = "";
vi.mock("./auth-service.js", () => ({
  resolveSession: async (id: string) => (id === "good" ? { id: "u1", customerId: sessionCustomerId, email: "a@example.com" } : undefined),
}));

const { mountDashboardApiTokens } = await import("./api-token-routes.js");
const { mountRest } = await import("../rest/mount.js");
const { mountMcp } = await import("../mcp/mount.js");

const runIfDb = process.env.DATABASE_URL ? describe : describe.skip;

runIfDb("API設定のトークン", () => {
  let server: Server;
  let origin: string;
  let mine: CustomerRecord;
  let other: CustomerRecord;
  const calls: string[] = [];

  const api = async (method: string, path = "", body?: unknown, session = "good") => {
    const res = await fetch(`${origin}/dashboard-api/api-settings${path}`, {
      method,
      headers: { "Content-Type": "application/json", Cookie: `dashboard_session=${session}` },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, cache: res.headers.get("cache-control"), text, body: text ? JSON.parse(text) : undefined };
  };
  const rest = async (slug: string, token: string) =>
    (await fetch(`${origin}/v1/customers/${slug}/tools`, { headers: { Authorization: `Bearer ${token}` } })).status;
  const mcp = async (slug: string, token: string) =>
    (
      await fetch(`${origin}/mcp/${slug}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      })
    ).status;

  beforeAll(async () => {
    const app = express();
    app.use(express.json());
    const router = { getCatalogFor: async (slug: string) => (calls.push(slug), []) } as unknown as Router;
    mountRest(app, router);
    mountMcp(app, router);
    mountDashboardApiTokens(app);
    server = await new Promise<Server>((resolve) => {
      const s = app.listen(0, "127.0.0.1", () => resolve(s));
    });
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  beforeEach(async () => {
    const unique = `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
    mine = await upsertCustomer(`test-api-${unique}`);
    other = await upsertCustomer(`test-api-other-${unique}`);
    sessionCustomerId = mine.id;
    logged.length = 0;
  });

  afterEach(() => vi.unstubAllEnvs());

  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
    await closeDb();
  });

  it("発行した時だけ全体を返し、DBにもログにも本体を残さない", async () => {
    const created = await api("POST", "/tokens", { name: " GAS用 " });
    expect(created.status).toBe(201);
    expect(created.cache).toBe("no-store");
    const { token, item } = created.body;
    expect(token).toMatch(/^vaixio_[\w-]{43}$/);
    expect(item).toMatchObject({ name: "GAS用", hint: token.slice(-4), lastUsedAt: null });

    const listed = await api("GET");
    expect(listed.body).toMatchObject({ customerId: mine.slug, limit: 10, managedToken: false, tokens: [{ id: item.id }] });
    expect(listed.text).not.toContain(token);
    expect(JSON.stringify(await getDb().select().from(apiTokens).where(eq(apiTokens.id, item.id)))).not.toContain(token);
    expect(logged).toMatchObject([{ phase: "api_token_created", message: `dashboard_user=u1 token=${item.id}` }]);
    expect(JSON.stringify(logged)).not.toContain(token);
  });

  it("RESTとMCPで自分のお店だけに使え、停止すると使えなくなる", async () => {
    const { token, item } = (await api("POST", "/tokens", { name: "AI用" })).body;
    expect(await rest(mine.slug, token)).toBe(200);
    expect(await mcp(mine.slug, token)).toBe(200);
    expect((await api("GET")).body.tokens[0].lastUsedAt).not.toBeNull();
    expect(await rest(other.slug, token)).toBe(401);
    expect(await mcp(other.slug, token)).toBe(401);
    expect(await rest(mine.slug, `${token.slice(0, -1)}${token.endsWith("A") ? "B" : "A"}`)).toBe(401);

    suspended.add(mine.slug);
    expect(await rest(mine.slug, token)).toBe(401);
    suspended.clear();

    expect((await api("DELETE", `/tokens/${item.id}`)).status).toBe(204);
    expect(await rest(mine.slug, token)).toBe(401);
    expect(await mcp(mine.slug, token)).toBe(401);
  });

  it("環境変数のトークンもこれまで通り使え、画面には有無だけを出す", async () => {
    vi.stubEnv(`VAULT__${mine.slug.toUpperCase().replace(/[^A-Z0-9]/g, "_")}__MCP_TOKEN`, "operator-token-value");
    expect(await rest(mine.slug, "operator-token-value")).toBe(200);
    const listed = await api("GET");
    expect(listed.body).toMatchObject({ managedToken: true, tokens: [] });
    expect(listed.text).not.toContain("operator-token-value");
  });

  it("ほかのお店のトークンは見えず、停止もできない", async () => {
    const theirs = (await repo.createApiToken(other.id, "x"))!;
    expect((await api("GET")).body.tokens).toEqual([]);
    expect((await api("DELETE", `/tokens/${theirs.item.id}`)).status).toBe(404);
    expect((await api("DELETE", "/tokens/not-a-uuid")).status).toBe(404);
    expect(await rest(other.slug, theirs.token)).toBe(200);
  });

  it("同時に発行しても10件を超えず、名前が無ければ断る", async () => {
    const results = await Promise.all(Array.from({ length: 12 }, (_, i) => api("POST", "/tokens", { name: `t${i}` })));
    expect(results.filter((r) => r.status === 201)).toHaveLength(10);
    expect(results.filter((r) => r.status === 409 && r.body.error === "API_TOKEN_LIMIT")).toHaveLength(2);
    expect((await api("POST", "/tokens", { name: "  " })).status).toBe(400);
  });

  it("未ログインでは何もできない", async () => {
    expect((await api("GET", "", undefined, "bad")).status).toBe(401);
    expect((await api("POST", "/tokens", { name: "x" }, "bad")).status).toBe(401);
  });

  it("最後に使った日時の更新は1分に1回まで", async () => {
    const { item } = (await repo.createApiToken(mine.id, "x"))!;
    const at = async () => (await repo.listApiTokens(mine.id))[0].lastUsedAt?.toISOString();
    await repo.touchApiToken(item.id, new Date("2027-01-01T00:00:00Z"));
    await repo.touchApiToken(item.id, new Date("2027-01-01T00:00:30Z"));
    expect(await at()).toBe("2027-01-01T00:00:00.000Z");
    await repo.touchApiToken(item.id, new Date("2027-01-01T00:01:30Z"));
    expect(await at()).toBe("2027-01-01T00:01:30.000Z");
  });
});
