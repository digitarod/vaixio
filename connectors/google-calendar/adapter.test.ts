import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const store = vi.hoisted(() => ({ token: undefined as Record<string, unknown> | undefined, saved: [] as Array<Record<string, unknown>> }));
vi.mock("../../core/auth-vault/token-store.js", () => ({
  getOAuthToken: async () => store.token,
  saveOAuthToken: async (t: Record<string, unknown>) => void store.saved.push(t),
}));
const { default: adapter } = await import("./adapter.js");

const ctx = { traceId: "t", customer: "shop", dryRun: false };
const EVENT = { event_id: "abc123", summary: "カット 田中様", start: "2027-01-10T04:30:00Z", end: "2027-01-10T05:30:00Z" };
const QUERY = { calendar_ids: ["primary"], time_min: "2027-01-10T00:00:00Z", time_max: "2027-01-11T00:00:00Z" };
let calls: Array<{ url: string; method?: string; body?: unknown }>;
let respond: (url: string) => Response;
const json = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status });

describe("google_calendar adapter (fixture)", () => {
  beforeEach(() => {
    vi.stubEnv("GOOGLE_CALENDAR_CLIENT_ID", "id");
    vi.stubEnv("GOOGLE_CALENDAR_CLIENT_SECRET", "secret");
    store.token = { accessToken: "a", refreshToken: "r", accountId: "cal@group", expiresAt: new Date(Date.now() + 3600_000).toISOString() };
    [store.saved, calls] = [[], []];
    respond = () => json(200);
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      calls.push({ url, method: init?.method, body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined });
      return respond(url);
    });
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("予定のある時間だけを返す", async () => {
    const busy = [{ start: "2027-01-10T01:00:00Z", end: "2027-01-10T02:00:00Z" }];
    respond = () => json(200, { calendars: { primary: { busy } } });
    expect(await adapter.invoke("google_calendar.freebusy.query", QUERY, ctx)).toEqual({ ok: true, data: { busy } });
  });

  it("読めないカレンダーがあれば、空きとせずエラーにする", async () => {
    respond = () => json(200, { calendars: { primary: { busy: [], errors: [{ domain: "global", reason: "notFound" }] } } });
    expect(await adapter.invoke("google_calendar.freebusy.query", QUERY, ctx)).toMatchObject({ ok: false, error: { code: "INVALID_INPUT" } });
    respond = () => json(200, { calendars: {} });
    expect(await adapter.invoke("google_calendar.freebusy.query", QUERY, ctx)).toMatchObject({ ok: false, error: { code: "UPSTREAM_DOWN" } });
  });

  it("VAIXIO予約のカレンダーに登録し、登録済みなら成功とする", async () => {
    respond = () => json(409);
    expect((await adapter.invoke("google_calendar.event.create", EVENT, ctx)).ok).toBe(true);
    expect(calls[0].url).toBe("https://www.googleapis.com/calendar/v3/calendars/cal%40group/events");
    expect(calls[0].body).toMatchObject({ id: "abc123", summary: "カット 田中様" });
  });

  it("dry_run では呼び出さず、先に消えている予定の取り消しは成功とする", async () => {
    await adapter.invoke("google_calendar.event.create", EVENT, { ...ctx, dryRun: true });
    await adapter.invoke("google_calendar.event.delete", { event_id: "abc123" }, { ...ctx, dryRun: true });
    expect(calls).toEqual([]);
    respond = () => json(410);
    expect((await adapter.invoke("google_calendar.event.delete", { event_id: "abc123" }, ctx)).ok).toBe(true);
  });

  it("回数の制限と権限の不足を分け、エラーに本文を残さない", async () => {
    respond = () => json(403, { error: { message: "田中様", errors: [{ reason: "rateLimitExceeded" }] } });
    await expect(adapter.invoke("google_calendar.event.create", EVENT, ctx)).rejects.toMatchObject({ status: 429, message: expect.not.stringContaining("田中") });
    respond = () => json(403, { error: { errors: [{ reason: "forbidden" }] } });
    await expect(adapter.invoke("google_calendar.event.create", EVENT, ctx)).rejects.toMatchObject({ status: 403 });
  });

  it("期限切れなら更新し、未連携・取り消し済みは再連携、一時的な障害は障害として扱う", async () => {
    store.token!.expiresAt = new Date().toISOString();
    respond = (url) => (url.includes("oauth2") ? json(200, { access_token: "new", expires_in: 3600 }) : json(200));
    expect((await adapter.invoke("google_calendar.event.create", EVENT, ctx)).ok).toBe(true);
    expect(store.saved[0]).toMatchObject({ accessToken: "new", refreshToken: "r" });
    respond = () => json(400, { error: "invalid_grant" });
    await expect(adapter.invoke("google_calendar.event.create", EVENT, ctx)).rejects.toMatchObject({ code: "AUTH_EXPIRED" });
    respond = () => json(503);
    await expect(adapter.invoke("google_calendar.event.create", EVENT, ctx)).rejects.toMatchObject({ status: 503 });
    store.token = undefined;
    await expect(adapter.invoke("google_calendar.event.create", EVENT, ctx)).rejects.toMatchObject({ code: "AUTH_EXPIRED" });
  });

  it("知らないツールは NOT_ALLOWED", async () => {
    expect(await adapter.invoke("google_calendar.unknown", {}, ctx)).toMatchObject({ ok: false, error: { code: "NOT_ALLOWED" } });
  });
});
