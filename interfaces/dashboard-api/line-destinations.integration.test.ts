import { createHmac } from "node:crypto";
import express from "express";
import { createServer, type Server } from "node:http";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { closeDb } from "../../core/db/client.js";
import { type CustomerRecord, upsertCustomer } from "../../core/db/repositories/customers.js";
import { addLineDestination, listLineDestinations, recordLineDestinationResult } from "../../core/db/repositories/line-destinations.js";
import { findLineSettings, upsertLineSender } from "../../core/db/repositories/line-settings.js";
import type { CustomerConfig } from "../../core/domain/schemas.js";
import type { Router } from "../../core/router/index.js";

/** 転送先の設定から、LINEの通知が実際に届くまで（specs/line-webhook-forwarding.md）。LINEのAPIだけ差し替える。 */
const configs: Record<string, CustomerConfig> = {};
vi.mock("../../core/registry/customer-config.js", () => ({ loadCustomerConfig: vi.fn(async (slug: string) => configs[slug]) }));
const logged: unknown[] = [];
vi.mock("../../core/telemetry/logger.js", () => ({ log: vi.fn(async (entry: unknown) => void logged.push(entry)) }));
let sessionCustomerId = "";
vi.mock("./auth-service.js", () => ({
  resolveSession: vi.fn(async (id: string) => (id === "good" ? { id: "u1", customerId: sessionCustomerId, email: "a@example.com" } : undefined)),
}));
const { mountDashboardLine } = await import("./line-routes.js");
const { mountLineWebhook } = await import("../webhooks/line-webhook.js");

const SECRET = "real-channel-secret";
const TOKEN = "real-access-token";
const CHANNEL_ID = "1650000000";
const sign = (body: string) => createHmac("sha256", SECRET).update(body).digest("base64");
const listen = (server: Server) =>
  new Promise<string>((resolve) =>
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      resolve(`http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`);
    }),
  );

const runIfDb = process.env.DATABASE_URL ? describe : describe.skip;

runIfDb("LINE webhook forwarding", () => {
  const originalEnv = { ...process.env };
  const realFetch = globalThis.fetch;
  let app: Server;
  let bot: Server;
  let baseUrl: string;
  let botUrl: string;
  let customer: CustomerRecord;
  let endpoint: string | undefined;
  let failEndpointUpdate = false;
  let botStatus = 200;
  let received: Array<{ path?: string; body: string; valid: boolean }> = [];

  const deliver = (body: string) =>
    realFetch(`${baseUrl}/webhooks/line/${customer.slug}`, { method: "POST", headers: { "x-line-signature": sign(body) }, body });
  const text = (userId: string, value: string) => ({ type: "message", replyToken: "rt", source: { type: "user", userId }, message: { id: "1", type: "text", text: value } });
  const api = async (method: string, path: string, body?: unknown) => {
    const res = await realFetch(`${baseUrl}/dashboard-api/line${path}`, {
      method,
      headers: { "Content-Type": "application/json", Cookie: "dashboard_session=good" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const raw = await res.text();
    return { status: res.status, body: raw ? JSON.parse(raw) : undefined };
  };
  const connect = (over: Record<string, unknown> = {}) => api("PUT", "/connection", { channel_id: CHANNEL_ID, channel_secret: SECRET, ...over });
  const input = (over: Record<string, unknown> = {}) => ({ name: "予約", url: `${botUrl}/hook`, kinds: ["message", "friend"], include_staff: false, enabled: true, ...over });

  async function fakeLine(target: string | URL | Request, init?: RequestInit): Promise<Response> {
    const path = String(target).slice("https://api.line.me/v2/bot".length);
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
    if (String(target) === "https://api.line.me/oauth2/v3/token") return json({ access_token: TOKEN, expires_in: 900 });
    if (path === "/info") return json({ displayName: "テスト店" });
    if (path === "/channel/webhook/endpoint" && init?.method === "PUT") {
      if (failEndpointUpdate) return json({}, 500);
      endpoint = JSON.parse(String(init.body)).endpoint;
      return json({});
    }
    if (path === "/channel/webhook/endpoint") return endpoint ? json({ endpoint, active: true }) : json({}, 404);
    if (path === "/channel/webhook/test") return json({ success: (await deliver('{"events":[]}')).status === 200 });
    return json({}, 404);
  }

  beforeAll(async () => {
    const tools = ["line.content.save", "line.message.reply", "line.message.send", "instagram.post.create"];
    const router = { getCatalogFor: async () => tools.map((name) => ({ definition: { name } })), handleToolCall: async () => ({ ok: true, data: {} }) } as unknown as Router;
    const root = express();
    mountLineWebhook(root, router);
    root.use(express.json());
    mountDashboardLine(root, router);
    app = createServer(root);
    baseUrl = await listen(app);
    bot = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        const body = Buffer.concat(chunks).toString("utf8");
        received.push({ path: req.url, body, valid: req.headers["x-line-signature"] === sign(body) });
        res.writeHead(botStatus).end();
      });
    });
    botUrl = await listen(bot);
  });

  beforeEach(async () => {
    process.env.VAULT_ENCRYPTION_KEY = Buffer.alloc(32, 9).toString("base64");
    process.env.VAIXIO_PUBLIC_BASE_URL = "https://vaixio.example.com";
    process.env.VAIXIO_ALLOWED_HOSTS = "vaixio.example.com";
    process.env.LINE_FORWARD_ALLOW_LOCAL = "1";
    delete process.env.LINE_API_BASE_URL;
    const slug = `test-forward-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
    customer = await upsertCustomer(slug);
    sessionCustomerId = customer.id;
    configs[slug] = { customer: slug, mcp_path: `/mcp/${slug}`, allowed_tools: [], credentials: {}, confirm_policy: { destructive: "dry_run_first" }, audit: false };
    endpoint = undefined;
    failEndpointUpdate = false;
    botStatus = 200;
    received = [];
    logged.length = 0;
    vi.stubGlobal("fetch", fakeLine);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    expect(JSON.stringify(logged)).not.toContain(botUrl);
  });
  afterAll(async () => {
    process.env = originalEnv;
    await Promise.all([app, bot].map((s) => new Promise((resolve) => s.close(resolve))));
    await closeDb();
  });

  it("forwards to several services with a signature they can verify, and leaves staff events out", async () => {
    await connect();
    expect((await api("POST", "/destinations", input())).status).toBe(201);
    const { body } = await api("POST", "/destinations", input({ name: "全部", url: `${botUrl}/all`, kinds: ["message", "postback", "friend", "other"], include_staff: true }));
    expect(body.destinations).toMatchObject([{ name: "予約", last: null }, { name: "全部", includeStaff: true }]);
    await upsertLineSender(customer.id, "Ustaff", "スタッフ");

    const raw = `{ "destination":"U",  "events": ${JSON.stringify([text("Uguest", "予約したい"), text("Ustaff", "新メニュー")])} }`;
    expect((await deliver(raw)).status).toBe(200);
    await vi.waitFor(() => expect(received).toHaveLength(2));
    expect(received.every((r) => r.valid)).toBe(true);
    expect(received.find((r) => r.path === "/all")!.body).toBe(raw);
    expect(JSON.parse(received.find((r) => r.path === "/hook")!.body).events).toEqual([text("Uguest", "予約したい")]);
    await vi.waitFor(async () => expect((await api("GET", "")).body.destinations).toMatchObject([{ last: { ok: true, detail: "http_200" } }, { last: { ok: true } }]));

    await deliver('{"events":[]}');
    expect((await realFetch(`${baseUrl}/webhooks/line/${customer.slug}`, { method: "POST", headers: { "x-line-signature": "bad" }, body: raw })).status).toBe(401);
    await new Promise((r) => setTimeout(r, 100));
    expect(received).toHaveLength(2);
  });

  it("checks input, limits and ownership", async () => {
    expect((await api("POST", "/destinations", input())).body.error).toBe("LINE_NOT_CONNECTED");
    await connect();
    expect((await api("POST", "/destinations", input({ url: "https://192.168.0.1/" }))).body.error).toBe("LINE_FORWARD_URL_INVALID");
    expect((await api("POST", "/destinations", input({ url: "https://vaixio.example.com/x" }))).body.error).toBe("LINE_FORWARD_URL_INVALID");
    expect((await api("POST", "/destinations", input({ kinds: [] }))).status).toBe(400);
    const added = await Promise.all([0, 1, 2, 3, 4, 5, 6].map((n) => api("POST", "/destinations", input({ url: `${botUrl}/${n}` }))));
    expect(added.map((r) => r.status).sort()).toEqual([201, 201, 201, 201, 201, 409, 409]);
    const [first, second] = await listLineDestinations(customer.id);
    expect((await api("POST", "/destinations", input({ url: first.url }))).body.error).toBe("LINE_FORWARD_DUPLICATE");
    expect((await api("PUT", `/destinations/${second.id}`, input({ url: first.url }))).body.error).toBe("LINE_FORWARD_DUPLICATE");

    const mine = customer;
    const other = await upsertCustomer(`${customer.slug}-other`);
    configs[other.slug] = { ...configs[mine.slug], customer: other.slug };
    sessionCustomerId = other.id;
    expect((await api("PUT", `/destinations/${first.id}`, input())).status).toBe(404);
    expect((await api("POST", `/destinations/${first.id}/test`)).status).toBe(404);
    await api("DELETE", `/destinations/${first.id}`);
    expect(await listLineDestinations(mine.id)).toHaveLength(5);
    sessionCustomerId = mine.id;
    expect((await api("DELETE", `/destinations/${first.id}`)).status).toBe(204);
    expect((await api("DELETE", "/destinations/nope")).status).toBe(404);
  });

  it("tests a destination, and clears the last result only when the URL changes", async () => {
    await connect();
    await api("POST", "/destinations", input());
    const [{ id }] = await listLineDestinations(customer.id);
    botStatus = 401;
    expect((await api("POST", `/destinations/${id}/test`)).body).toEqual({ ok: false, detail: "http_401" });
    expect(received).toMatchObject([{ valid: true }]);
    expect(JSON.parse(received[0].body).events).toEqual([]);
    expect((await api("PUT", `/destinations/${id}`, input({ enabled: false }))).body.destinations).toMatchObject([{ enabled: false, last: { ok: false, detail: "http_401" } }]);
    expect((await api("PUT", `/destinations/${id}`, input({ url: `${botUrl}/new` }))).body.destinations).toMatchObject([{ last: null }]);

    const at = new Date("2026-01-01T00:00:00Z");
    await recordLineDestinationResult(id, { ok: true, detail: "http_200" }, at);
    await recordLineDestinationResult(id, { ok: true, detail: "http_200" }, new Date(at.getTime() + 30_000));
    expect((await listLineDestinations(customer.id))[0].lastAt).toEqual(at);
  });

  it("keeps the previous webhook as a destination when switching", async () => {
    endpoint = `${botUrl}/old`;
    expect((await connect({ keep_existing: true })).body.error).toBe("LINE_WEBHOOK_IN_USE");
    failEndpointUpdate = true;
    expect((await connect({ replace_webhook: true, keep_existing: true })).body.error).toBe("LINE_UNAVAILABLE");
    expect(await findLineSettings(customer.slug)).toBeUndefined();
    expect(await listLineDestinations(customer.id)).toHaveLength(0);

    failEndpointUpdate = false;
    const { body } = await connect({ replace_webhook: true, keep_existing: true });
    expect(endpoint).toBe(`https://vaixio.example.com/webhooks/line/${customer.slug}`);
    expect(body.destinations).toMatchObject([{ url: `${botUrl}/old`, enabled: true, includeStaff: false }]);

    await deliver(JSON.stringify({ events: [text("Uguest", "こんにちは")] }));
    await vi.waitFor(() => expect(received).toMatchObject([{ path: "/old", valid: true }]));
    expect((await api("DELETE", "/connection")).status).toBe(204);
    expect(await listLineDestinations(customer.id)).toHaveLength(0);
  });

  it("changes nothing when the previous webhook cannot be forwarded to, and restores destinations when a later switch fails", async () => {
    endpoint = "https://10.0.0.1/hook";
    expect((await connect({ replace_webhook: true, keep_existing: true })).body.error).toBe("LINE_FORWARD_URL_INVALID");
    expect(endpoint).toBe("https://10.0.0.1/hook");
    expect(await findLineSettings(customer.slug)).toBeUndefined();

    endpoint = undefined;
    await connect();
    endpoint = `${botUrl}/old`;
    await addLineDestination(customer.id, { name: "元", url: `${botUrl}/old`, kinds: ["message"], includeStaff: false, enabled: false });
    failEndpointUpdate = true;
    await connect({ replace_webhook: true, keep_existing: true });
    expect(await listLineDestinations(customer.id)).toMatchObject([{ name: "元", enabled: false }]);
  });
});
