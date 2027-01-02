import { createHmac } from "node:crypto";
import express from "express";
import type { Server } from "node:http";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { closeDb, getDb } from "../../core/db/client.js";
import { type CustomerRecord, upsertCustomer } from "../../core/db/repositories/customers.js";
import { findLineSettings, listLineSenders, redeemLineSenderCode, saveLineKeys, setLineSenderCode } from "../../core/db/repositories/line-settings.js";
import { lineSettings } from "../../core/db/schema.js";
import type { CustomerConfig } from "../../core/domain/schemas.js";
import type { Router } from "../../core/router/index.js";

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
const { resolveLineAccessToken, sealLineSecret } = await import("../../core/registry/line-connection.js");

const SECRET = "real-channel-secret";
const TOKEN = "real-access-token";
const CHANNEL_ID = "1650000000";
/** 同じ名前の、もう1つのアカウント */
const OTHER = { id: "1650000001", secret: "other-channel-secret", token: "other-access-token" };
const LINE_TOOLS = ["line.content.save", "line.message.reply", "line.message.send", "instagram.post.create"];
const GBP_TOOLS = ["google_business_profile.post.create", "google_business_profile.photo.add"];

const runIfDb = process.env.DATABASE_URL ? describe : describe.skip;

runIfDb("dashboard LINE settings", () => {
  let server: Server;
  let baseUrl: string;
  let customer: CustomerRecord;
  let allowedTools: string[];
  let lineWebhook: { endpoint: string; active: boolean } | undefined;
  let failEndpointUpdate: boolean;
  const handled: Array<{ inbound: unknown; event: unknown }> = [];
  const toolCalls: Array<{ toolName: string; args: unknown }> = [];
  const realFetch = globalThis.fetch;
  const originalEnv = { ...process.env };

  const sign = (body: string, secret: string) => createHmac("sha256", secret).update(body).digest("base64");
  const deliver = (body: string, secret = SECRET, slug = customer.slug) =>
    realFetch(`${baseUrl}/webhooks/line/${slug}`, { method: "POST", headers: { "x-line-signature": sign(body, secret) }, body });
  const textEvent = (userId: string, text: string) =>
    JSON.stringify({ events: [{ type: "message", replyToken: "rt", source: { type: "user", userId }, message: { id: "1", type: "text", text } }] });
  const api = async (method: string, path: string, body?: unknown, cookie = "dashboard_session=good") => {
    const res = await realFetch(`${baseUrl}/dashboard-api/line${path}`, {
      method,
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    expect(text).not.toContain(SECRET);
    expect(text).not.toContain(TOKEN);
    return { status: res.status, body: text ? JSON.parse(text) : undefined };
  };
  const connect = (over: Record<string, unknown> = {}) =>
    api("PUT", "/connection", { channel_id: CHANNEL_ID, channel_secret: SECRET, ...over });

  /** LINE側の動き: トークンを確認し、接続テストでは「本物のシークレット」で署名した空イベントを実際に送る。 */
  async function fakeLine(input: string | URL | Request, init?: RequestInit): Promise<Response> {
    const url = String(input);
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    if (url === "https://api.line.me/oauth2/v3/token") {
      const sent = new URLSearchParams(String(init?.body));
      if (sent.get("client_id") === OTHER.id && sent.get("client_secret") === OTHER.secret) return json({ access_token: OTHER.token, expires_in: 900 });
      const ok = sent.get("client_id") === CHANNEL_ID && sent.get("client_secret") === SECRET;
      return ok ? json({ token_type: "Bearer", access_token: TOKEN, expires_in: 900 }) : json({ error: "invalid_client" }, 400);
    }
    if (url === "https://api.line.me/v2/oauth/verify") return json({ client_id: CHANNEL_ID });
    if (!url.startsWith("https://api.line.me/v2/bot")) throw new Error(`unexpected fetch: ${url}`);
    const bearer = new Headers(init?.headers).get("authorization");
    if (bearer === `Bearer ${OTHER.token}`) {
      const sub = url.slice("https://api.line.me/v2/bot".length);
      if (sub === "/info") return json({ displayName: "テスト店", basicId: "@other" });
      if (sub === "/channel/webhook/test") return json({ success: true });
      return sub === "/channel/webhook/endpoint" && init?.method !== "PUT" ? json({}, 404) : json({});
    }
    if (bearer !== `Bearer ${TOKEN}`) return json({ message: "Authentication failed" }, 401);
    const path = url.slice("https://api.line.me/v2/bot".length);
    if (path === "/info") return json({ displayName: "テスト店", basicId: "@first" });
    if (path.startsWith("/profile/")) return json({ displayName: `名前-${path.slice(9)}` });
    if (path === "/channel/webhook/endpoint" && init?.method === "PUT") {
      if (failEndpointUpdate) return json({}, 500);
      lineWebhook = { endpoint: JSON.parse(String(init.body)).endpoint, active: lineWebhook?.active ?? true };
      return json({});
    }
    if (path === "/channel/webhook/endpoint") return lineWebhook ? json(lineWebhook) : json({}, 404);
    if (path === "/channel/webhook/test") {
      const slug = new URL(JSON.parse(String(init?.body)).endpoint).pathname.split("/").pop()!;
      const res = await deliver('{"destination":"U","events":[]}', SECRET, slug);
      return json({ success: res.status === 200, statusCode: res.status, reason: res.status === 200 ? "OK" : "ERROR_STATUS_CODE" });
    }
    return json({}, 404);
  }

  beforeAll(async () => {
    const router = {
      getCatalogFor: async () => allowedTools.map((name) => ({ definition: { name } })),
      handleToolCall: async (call: { toolName: string; args: unknown }) => {
        toolCalls.push(call);
        return { ok: true, data: { locations: [] } };
      },
    } as unknown as Router;
    const root = express();
    mountLineWebhook(root, router, { handle: async (_c, _id, inbound, event) => void handled.push({ inbound, event }) });
    root.use(express.json());
    mountDashboardLine(root, router);
    await new Promise<void>((resolve) => {
      server = root.listen(0, () => resolve());
    });
    const address = server.address();
    if (address && typeof address === "object") baseUrl = `http://127.0.0.1:${address.port}`;
  });

  beforeEach(async () => {
    process.env.VAULT_ENCRYPTION_KEY = Buffer.alloc(32, 9).toString("base64");
    process.env.VAIXIO_PUBLIC_BASE_URL = "https://vaixio.example.com";
    process.env.VAIXIO_ALLOWED_HOSTS = "vaixio.example.com,old.example.com";
    delete process.env.LINE_API_BASE_URL;
    delete process.env.LINE_WEBHOOK_BASE_URL;
    const slug = `test-line-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
    customer = await upsertCustomer(slug);
    sessionCustomerId = customer.id;
    configs[slug] = { customer: slug, mcp_path: `/mcp/${slug}`, allowed_tools: [], credentials: {}, confirm_policy: { destructive: "dry_run_first" }, audit: false };
    allowedTools = [...LINE_TOOLS];
    lineWebhook = undefined;
    failEndpointUpdate = false;
    handled.length = 0;
    toolCalls.length = 0;
    logged.length = 0;
    vi.stubGlobal("fetch", fakeLine);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    expect(JSON.stringify(logged)).not.toContain(TOKEN);
    expect(JSON.stringify(logged)).not.toContain(SECRET);
  });

  afterAll(async () => {
    process.env = originalEnv;
    await new Promise((resolve) => server.close(resolve));
    await closeDb();
  });

  it("requires login and a contract that includes the LINE tools", async () => {
    expect((await api("GET", "", undefined, "dashboard_session=bad")).status).toBe(401);
    allowedTools = ["line.message.send"];
    expect((await api("GET", "")).body).toMatchObject({ available: false, availableTargets: [], managedBy: "none", connected: false });
    expect((await connect()).status).toBe(403);
  });

  it("connects: verifies, stores encrypted keys, and points LINE at our webhook", async () => {
    const { status, body } = await connect({ channel_secret: ` ${SECRET}\n` });
    expect(status).toBe(200);
    const url = `https://vaixio.example.com/webhooks/line/${customer.slug}`;
    expect(body).toMatchObject({ connected: true, managedBy: "dashboard", tokenMode: "auto", botName: "テスト店", webhook: { url, status: "active" }, availableTargets: ["instagram"], targets: [], senders: [] });
    expect(lineWebhook?.endpoint).toBe(url);
    const [row] = await getDb().select().from(lineSettings).where(eq(lineSettings.customerId, customer.id));
    expect(JSON.stringify(row)).not.toContain(TOKEN);
    expect(row).toMatchObject({ channelId: CHANNEL_ID, accessTokenEnc: null });
    expect(JSON.stringify(row)).not.toContain(SECRET);
    expect(await resolveLineAccessToken(customer.slug)).toBe(TOKEN);
  });

  it("reports a wrong channel id or secret and leaves nothing behind", async () => {
    expect((await connect({ channel_id: "999" })).body.error).toBe("LINE_KEYS_INVALID");
    expect((await connect({ channel_secret: "wrong" })).body.error).toBe("LINE_KEYS_INVALID");
    expect((await connect({ channel_id: "@shop" })).body.error).toBe("INVALID_INPUT");
    expect((await connect({ channel_id: undefined, access_token: TOKEN })).body.error).toBe("INVALID_INPUT");
    expect((await connect({ channel_secret: "has space" })).body.error).toBe("INVALID_INPUT");
    failEndpointUpdate = true;
    expect((await connect()).body.error).toBe("LINE_UNAVAILABLE");
    expect(await findLineSettings(customer.slug)).toBeUndefined();
    expect(lineWebhook).toBeUndefined();
  });

  it("keeps the working keys when a later change fails", async () => {
    await connect();
    expect((await connect({ channel_secret: "wrong" })).body.error).toBe("LINE_KEYS_INVALID");
    expect((await deliver('{"events":[]}')).status).toBe(200);
  });

  it("keeps shops on a stored long-lived token working, and drops it when they re-register", async () => {
    await saveLineKeys(customer.id, {
      channelSecretEnc: sealLineSecret(customer.id, "channel_secret", SECRET),
      channelId: null,
      accessTokenEnc: sealLineSecret(customer.id, "access_token", TOKEN),
      botName: "テスト店",
    });
    expect((await api("GET", "")).body).toMatchObject({ connected: true, tokenMode: "manual" });
    expect(await resolveLineAccessToken(customer.slug)).toBe(TOKEN);
    expect((await deliver('{"events":[]}')).status).toBe(200);
    expect((await connect({ channel_secret: "wrong" })).status).toBe(400);
    expect((await findLineSettings(customer.slug))?.accessTokenEnc).not.toBeNull();
    expect((await connect()).body.tokenMode).toBe("auto");
    expect((await findLineSettings(customer.slug))?.accessTokenEnc).toBeNull();
  });

  it("asks before replacing another webhook, and keeps our own on another domain", async () => {
    lineWebhook = { endpoint: "https://chatbot.example.net/hook", active: true };
    const blocked = await connect();
    expect(blocked).toMatchObject({ status: 409, body: { error: "LINE_WEBHOOK_IN_USE", message: "https://chatbot.example.net/hook" } });
    expect(lineWebhook.endpoint).toBe("https://chatbot.example.net/hook");
    expect((await connect({ replace_webhook: true })).status).toBe(200);
    expect(lineWebhook.endpoint).toContain("vaixio.example.com");

    const own = `https://old.example.com/webhooks/line/${customer.slug}`;
    lineWebhook = { endpoint: own, active: false };
    expect((await connect()).body.webhook.status).toBe("inactive");
    expect(lineWebhook.endpoint).toBe(own);
  });

  it("asks before switching to another account with the same name, for both token modes", async () => {
    const other = { channel_id: OTHER.id, channel_secret: OTHER.secret };
    const asked = { status: 409, body: { error: "LINE_ACCOUNT_DIFFERENT", message: "今つながっているのは「テスト店」（@first）、貼り付けた値は「テスト店」（@other）のものです。" } };
    await connect();
    expect(await connect(other)).toMatchObject(asked);
    expect((await findLineSettings(customer.slug))?.channelId).toBe(CHANNEL_ID);
    expect((await connect()).status).toBe(200); // 同じアカウントなら聞かない

    const accessTokenEnc = sealLineSecret(customer.id, "access_token", TOKEN);
    await saveLineKeys(customer.id, { channelSecretEnc: sealLineSecret(customer.id, "channel_secret", SECRET), channelId: null, accessTokenEnc, botName: "テスト店" });
    expect(await connect(other)).toMatchObject(asked);
    expect((await connect({ ...other, switch_account: true })).status).toBe(200);
    expect((await findLineSettings(customer.slug))?.channelId).toBe(OTHER.id);
  });

  it("uses LINE_WEBHOOK_BASE_URL for the webhook only, and keeps the old domain working", async () => {
    await connect();
    process.env.VAIXIO_ALLOWED_HOSTS = "vaixio.example.com,line.example.com";
    process.env.LINE_WEBHOOK_BASE_URL = "https://line.example.com";
    const url = `https://line.example.com/webhooks/line/${customer.slug}`;
    expect((await api("GET", "")).body.webhook).toEqual({ url, status: "active" });
    lineWebhook = undefined;
    expect((await connect()).body.webhook).toEqual({ url, status: "active" });
    expect(lineWebhook).toMatchObject({ endpoint: url });
  });

  it("takes over config.yaml settings once, and never falls back to them after disconnecting", async () => {
    configs[customer.slug].line_inbound = { allowed_senders: ["Uold"], targets: ["instagram"], confirm: "none" };
    expect((await api("GET", "")).body).toMatchObject({ managedBy: "config", senders: [], targets: ["instagram"], confirm: false });
    expect((await connect({ channel_secret: "wrong" })).body.error).toBe("LINE_KEYS_INVALID");
    expect((await api("GET", "")).body.managedBy).toBe("config");

    const { body } = await connect();
    expect(body).toMatchObject({ managedBy: "dashboard", targets: ["instagram"], confirm: false });
    expect(body.senders).toMatchObject([{ name: "名前-Uold" }]);
    expect(JSON.stringify(body.senders)).not.toContain('"Uold"');

    expect((await api("DELETE", "/connection")).status).toBe(204);
    expect((await api("GET", "")).body).toMatchObject({ connected: false, managedBy: "dashboard", senders: [] });
    expect((await deliver(textEvent("Uold", "hi"))).status).toBe(404);
    await expect(resolveLineAccessToken(customer.slug)).rejects.toMatchObject({ status: 401 });
  });

  it("saves only targets included in the contract", async () => {
    const google = { account_id: "111", location_id: "222", name: "本店" };
    expect((await api("PUT", "/settings", { targets: ["instagram"], confirm: true })).body.error).toBe("LINE_NOT_CONNECTED");
    await connect();
    expect((await api("PUT", "/settings", { targets: ["google_business_profile"], google_location: google, confirm: true })).status).toBe(403);
    allowedTools = [...LINE_TOOLS, ...GBP_TOOLS];
    expect((await api("PUT", "/settings", { targets: ["google_business_profile"], confirm: true })).status).toBe(400);
    expect((await api("PUT", "/settings", { targets: [], confirm: true })).status).toBe(400);
    const saved = await api("PUT", "/settings", { targets: ["instagram", "google_business_profile"], google_location: google, confirm: false });
    expect(saved.body).toMatchObject({ targets: ["instagram", "google_business_profile"], googleLocation: google, confirm: false });
  });

  it("turns review notices on only with a Google shop and the contract (specs/review-reply.md §6)", async () => {
    allowedTools = [...LINE_TOOLS, ...GBP_TOOLS, "google_business_profile.review.list", "google_business_profile.review.reply", "ai_writer.review_reply.suggest"];
    await api("PUT", "/connection", { channel_id: CHANNEL_ID, channel_secret: SECRET });
    expect((await api("PUT", "/reviews", { enabled: true })).body.error).toBe("INVALID_INPUT");
    const google_location = { account_id: "1", location_id: "2", name: "本店" };
    await api("PUT", "/settings", { targets: ["google_business_profile"], google_location, confirm: true });
    expect((await api("PUT", "/reviews", { enabled: true })).body.reviews).toMatchObject({ available: true, enabled: true, error: null });
    const since = (await findLineSettings(customer.slug))?.reviewNotifySince;
    await api("PUT", "/reviews", { enabled: true });
    expect((await findLineSettings(customer.slug))?.reviewNotifySince).toEqual(since);
    expect((await api("PUT", "/reviews", { enabled: false })).body.reviews.enabled).toBe(false);
    allowedTools = [...LINE_TOOLS, ...GBP_TOOLS];
    expect((await api("PUT", "/reviews", { enabled: true })).status).toBe(403);
  });

  it("registers staff by a one-time code, passes their events on, and can remove them", async () => {
    await connect();
    await api("PUT", "/settings", { targets: ["instagram"], confirm: true });
    const { body: issued } = await api("POST", "/sender-code");
    expect(issued.code).toMatch(/^[A-Z0-9]{8}$/);

    await deliver(textEvent("Ustaff", "登録 WRNGCDE2"));
    await deliver(textEvent("Ustaff", `登録\u3000${issued.code.toLowerCase()}`));
    await vi.waitFor(async () => expect((await listLineSenders(customer.id))[0]?.displayName).toBe("名前-Ustaff"));
    expect(toolCalls).toHaveLength(1); // 間違ったコードには返信しない
    await deliver(textEvent("Uother", `登録 ${issued.code}`));
    await deliver(textEvent("Ustaff", "新メニュー"));
    await vi.waitFor(() => expect(handled).toHaveLength(1));
    expect(handled[0]).toMatchObject({ inbound: { targets: ["instagram"], confirm: "line" }, event: { text: "新メニュー" } });
    const senders = (await api("GET", "")).body.senders;
    expect(senders).toHaveLength(1);

    // 別の顧客からは外せない
    const mine = customer;
    const other = await upsertCustomer(`${customer.slug}-other`);
    configs[other.slug] = { ...configs[mine.slug], customer: other.slug };
    sessionCustomerId = other.id;
    await api("DELETE", `/senders/${senders[0].id}`);
    expect(await listLineSenders(mine.id)).toHaveLength(1);

    sessionCustomerId = mine.id;
    expect((await api("DELETE", `/senders/${senders[0].id}`)).status).toBe(204);
    await deliver(textEvent("Ustaff", "もう送れない"));
    await new Promise((r) => setTimeout(r, 100));
    expect(handled).toHaveLength(1);
  });

  it("rejects an expired code", async () => {
    await connect();
    await setLineSenderCode(customer.id, "hash", new Date(Date.now() - 1000));
    expect(await redeemLineSenderCode(customer.id, "hash", "Ulate")).toBe(false);
  });

  it("returns 503 instead of falling back when the keys cannot be decrypted", async () => {
    await connect();
    process.env.VAULT_ENCRYPTION_KEY = Buffer.alloc(32, 1).toString("base64");
    expect((await deliver('{"events":[]}')).status).toBe(503);
  });
});
