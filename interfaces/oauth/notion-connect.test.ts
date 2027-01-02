import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ tools: ["notion.source.list"], saved: [] as Array<Record<string, unknown>> }));
vi.mock("../../core/registry/customer-config.js", () => ({ loadCustomerConfig: async () => ({ allowed_tools: state.tools }) }));
vi.mock("../../core/auth-vault/token-store.js", () => ({ saveOAuthToken: async (t: Record<string, unknown>) => void state.saved.push(t) }));
const { mountNotionOAuth } = await import("./notion-connect.js");
const { signState } = await import("./oauth-flow.js");

const realFetch = globalThis.fetch;
let server: Server;
let status: number;
let sent: RequestInit | undefined;

describe("Notion連携", () => {
  beforeEach(() => {
    vi.stubEnv("NOTION_CLIENT_ID", "id");
    vi.stubEnv("NOTION_CLIENT_SECRET", "secret");
    vi.stubEnv("VAIXIO_PUBLIC_BASE_URL", "https://vaixio.example.com");
    vi.stubEnv("VAIXIO_ALLOWED_HOSTS", "");
    vi.stubEnv("OAUTH_STATE_SECRET", "s");
    Object.assign(state, { tools: ["notion.source.list"], saved: [] });
    [status, sent] = [200, undefined];
    vi.stubGlobal("fetch", async (_url: string, init?: RequestInit) => {
      sent = init;
      return Response.json({ access_token: "a", refresh_token: "r", workspace_id: "w", workspace_name: null }, { status });
    });
    const app = express();
    mountNotionOAuth(app);
    server = app.listen(0);
  });
  afterEach(() => {
    server.close();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });
  const open = async (path: string): Promise<URLSearchParams> => {
    const res = await realFetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}${path}`, { redirect: "manual" });
    return new URL(res.headers.get("location")!).searchParams;
  };

  it("許可画面へ送り、契約に無い・準備が無いお店では始めない", async () => {
    const params = await open("/oauth/notion/start?customer=shop");
    expect(Object.fromEntries(params)).toMatchObject({ client_id: "id", owner: "user", response_type: "code", redirect_uri: "https://vaixio.example.com/oauth/notion/callback" });
    vi.stubEnv("NOTION_CLIENT_ID", "");
    expect((await open("/oauth/notion/start?customer=shop")).get("message")).toContain("準備");
    state.tools = [];
    expect((await open("/oauth/notion/start?customer=shop")).get("message")).toContain("契約");
  });

  it("許可されたら保存し、失敗・取りやめでは保存しない", async () => {
    const callback = (query: string) => open(`/oauth/notion/callback?${query}&state=${signState("shop")}`);
    expect((await callback("error=access_denied")).get("connect_error")).toBe("notion");
    status = 400;
    expect((await callback("code=c")).get("connect_error")).toBe("notion");
    expect((await open("/oauth/notion/callback?code=c&state=bad")).get("connect_error")).toBe("notion");
    expect(state.saved).toEqual([]);
    status = 200;
    expect((await callback("code=c")).get("connected")).toBe("notion");
    expect(sent?.headers).toMatchObject({ Authorization: `Basic ${Buffer.from("id:secret").toString("base64")}` });
    expect(state.saved).toMatchObject([{ customer: "shop", platform: "notion", accountId: "w", accountName: "Notion", refreshToken: "r", expiresAt: null }]);
  });
});
