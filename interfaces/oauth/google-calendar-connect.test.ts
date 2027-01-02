import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import express from "express";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ tools: ["google_calendar.event.create"], token: undefined as { accountId: string } | undefined, saved: [] as Array<Record<string, unknown>> }));
vi.mock("../../core/registry/customer-config.js", () => ({ loadCustomerConfig: async () => ({ allowed_tools: state.tools }) }));
vi.mock("../../core/auth-vault/token-store.js", () => ({
  getOAuthToken: async () => state.token,
  saveOAuthToken: async (t: Record<string, unknown>) => void state.saved.push(t),
}));
const { mountGoogleCalendarOAuth } = await import("./google-calendar-connect.js");
const { signState } = await import("./oauth-flow.js");

const FREEBUSY = "https://www.googleapis.com/auth/calendar.freebusy";
const BOTH = `${FREEBUSY} https://www.googleapis.com/auth/calendar.app.created`;
const realFetch = globalThis.fetch;
let server: Server;
let scope: string;
let previousStatus: number;
let created: number;

describe("Googleカレンダー連携", () => {
  beforeEach(async () => {
    vi.stubEnv("GOOGLE_CALENDAR_CLIENT_ID", "id");
    vi.stubEnv("GOOGLE_CALENDAR_CLIENT_SECRET", "secret");
    vi.stubEnv("VAIXIO_PUBLIC_BASE_URL", "https://vaixio.example.com");
    vi.stubEnv("VAIXIO_ALLOWED_HOSTS", "");
    vi.stubEnv("OAUTH_STATE_SECRET", "s");
    Object.assign(state, { tools: ["google_calendar.event.create"], token: undefined, saved: [] });
    [scope, previousStatus, created] = [BOTH, 200, 0];
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      if (url.includes("oauth2")) return Response.json({ access_token: "a", refresh_token: "r", expires_in: 3600, scope });
      if (init?.method === "POST") return Response.json({ id: `new-${++created}` });
      return new Response("{}", { status: previousStatus });
    });
    const app = express();
    mountGoogleCalendarOAuth(app);
    server = app.listen(0);
  });
  afterEach(() => {
    server.close();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  const open = async (path: string): Promise<URL> => {
    const res = await realFetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}${path}`, { redirect: "manual" });
    return new URL(res.headers.get("location")!);
  };
  const callback = () => open(`/oauth/google-calendar/callback?code=c&state=${signState("shop")}`);

  it("2つの権限だけを求め、契約に無いお店では始めない", async () => {
    expect((await open("/oauth/google-calendar/start?customer=shop")).searchParams.get("scope")).toBe(BOTH);
    state.tools = ["instagram.post.create"];
    expect((await open("/oauth/google-calendar/start?customer=shop")).searchParams.get("connect_error")).toBe("google_calendar");
  });

  it("専用のカレンダーを作って保存し、連携し直した時は同じものを使う", async () => {
    expect((await callback()).searchParams.get("connected")).toBe("google_calendar");
    state.token = { accountId: "new-1" };
    await callback();
    previousStatus = 404;
    await callback();
    expect(state.saved.map((t) => t.accountId)).toEqual(["new-1", "new-1", "new-2"]);
  });

  it("権限が足りない・期限切れの時は保存しない", async () => {
    scope = FREEBUSY;
    expect((await callback()).searchParams.get("message")).toContain("両方にチェック");
    expect((await open("/oauth/google-calendar/callback?code=c&state=bad")).searchParams.get("connect_error")).toBe("google_calendar");
    expect(state.saved).toEqual([]);
  });
});
