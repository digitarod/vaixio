import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import express from "express";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const saveOAuthToken = vi.hoisted(() => vi.fn());
vi.mock("../../core/auth-vault/token-store.js", () => ({ saveOAuthToken }));
vi.mock("../../core/registry/customer-config.js", () => ({
  loadCustomerConfig: async (slug: string) => (slug === "acme" ? { display_name: "Acme" } : undefined),
}));

import { mountConnectGuard } from "./connect-guard.js";
import { mountGoogleBusinessProfileOAuth } from "./google-business-profile-connect.js";
import { signState } from "./oauth-flow.js";

const PATH = "/oauth/google-business-profile";
const ENV = {
  OAUTH_STATE_SECRET: "state_secret",
  VAIXIO_PUBLIC_BASE_URL: "https://app.example.com",
  GOOGLE_BUSINESS_PROFILE_CLIENT_ID: "client-id",
  GOOGLE_BUSINESS_PROFILE_CLIENT_SECRET: "client-secret",
  VAIXIO_ALLOWED_HOSTS: "",
  GOOGLE_BUSINESS_PROFILE_REDIRECT_BASE_URL: "",
};

describe("Googleビジネスプロフィール連携の戻り先", () => {
  const realFetch = globalThis.fetch;
  let server: Server;
  let origin: string;
  let exchanged: URLSearchParams | undefined;

  const get = (path: string) => realFetch(origin + path, { redirect: "manual" });
  const redirectUriOf = async () =>
    new URL((await get(`${PATH}/start?customer=acme`)).headers.get("location") ?? "").searchParams.get("redirect_uri");

  beforeEach(async () => {
    for (const [name, value] of Object.entries(ENV)) vi.stubEnv(name, value);
    exchanged = undefined;
    saveOAuthToken.mockReset();
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      if (url.startsWith("https://oauth2.googleapis.com/token")) {
        exchanged = init?.body as URLSearchParams;
        return Response.json({ access_token: "at", refresh_token: "rt", expires_in: 3600 });
      }
      return Response.json({ accounts: [{ name: "accounts/1", accountName: "Acme" }] });
    });
    const app = express();
    mountConnectGuard(app, async () => "acme");
    mountGoogleBusinessProfileOAuth(app);
    server = await new Promise<Server>((resolve) => {
      const s = app.listen(0, "127.0.0.1", () => resolve(s));
    });
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    await new Promise((resolve) => server.close(resolve));
  });

  it("未設定なら VAIXIO_PUBLIC_BASE_URL に戻る", async () => {
    expect(await redirectUriOf()).toBe(`https://app.example.com${PATH}/callback`);
  });

  it("設定すると、許可の開始とトークンの取得の両方でそのドメインを使う", async () => {
    vi.stubEnv("GOOGLE_BUSINESS_PROFILE_REDIRECT_BASE_URL", "https://dash.example.com");
    expect(await redirectUriOf()).toBe(`https://dash.example.com${PATH}/callback`);

    const host = new URL(origin).host;
    const res = await get(`${PATH}/callback?code=c&state=${encodeURIComponent(signState("acme", host))}`);
    expect(exchanged?.get("redirect_uri")).toBe(`https://dash.example.com${PATH}/callback`);
    expect(saveOAuthToken).toHaveBeenCalledOnce();
    expect(saveOAuthToken).toHaveBeenCalledWith(expect.objectContaining({ connectedAt: expect.any(String) }));
    expect(new URL(res.headers.get("location") ?? "").host).toBe(host);
  });

  it("別のホストで始めた連携は、そのホストに戻してから完了する", async () => {
    vi.stubEnv("GOOGLE_BUSINESS_PROFILE_REDIRECT_BASE_URL", "https://dash.example.com");
    const res = await get(`${PATH}/callback?code=c&state=${encodeURIComponent(signState("acme", "app.example.com"))}`);
    const location = new URL(res.headers.get("location") ?? "");
    expect(location.origin + location.pathname).toBe(`https://app.example.com${PATH}/callback`);
    expect(saveOAuthToken).not.toHaveBeenCalled();
  });
});
