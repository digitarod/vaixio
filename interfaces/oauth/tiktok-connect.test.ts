import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as tokenStore from "../../core/auth-vault/token-store.js";
import * as customerConfig from "../../core/registry/customer-config.js";
import { signState, verifyState } from "./oauth-flow.js";
import { buildTikTokAuthorizeUrl, type CallbackOutcome, handleTikTokCallback, notConfiguredOutcome } from "./tiktok-connect.js";

function jsonResponse(status: number, body: unknown) {
  return { ok: status >= 200 && status < 300, status, json: async () => body, text: async () => JSON.stringify(body) };
}

const tokenBody = {
  access_token: "act.1",
  refresh_token: "rft.1",
  expires_in: 7200,
  refresh_expires_in: 15552000,
  open_id: "open-1",
  scope: "user.info.basic,video.publish,video.upload",
  token_type: "Bearer",
};

function mockTikTokFetch(token = tokenBody) {
  const fetchMock = vi.fn().mockImplementation(async (url: string) => {
    if (url.startsWith("https://open.tiktokapis.com/v2/oauth/token/")) return jsonResponse(200, token);
    if (url.startsWith("https://open.tiktokapis.com/v2/user/info/")) {
      return jsonResponse(200, { data: { user: { open_id: "open-1", display_name: "サロン" } }, error: { code: "ok" } });
    }
    throw new Error(`unexpected fetch ${url}`);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function redirectOf(outcome: CallbackOutcome) {
  if (outcome.kind !== "redirect") throw new Error(`expected redirect, got page ${outcome.page.status}`);
  return outcome;
}

describe("tiktok oauth connect", () => {
  beforeEach(() => {
    process.env.TIKTOK_CLIENT_KEY = "ck";
    process.env.TIKTOK_CLIENT_SECRET = "cs";
    process.env.VAIXIO_PUBLIC_BASE_URL = "https://mcp.example.com";
    process.env.OAUTH_STATE_SECRET = "state_secret";
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    for (const k of ["TIKTOK_CLIENT_KEY", "TIKTOK_CLIENT_SECRET", "VAIXIO_PUBLIC_BASE_URL", "OAUTH_STATE_SECRET"]) delete process.env[k];
  });

  it("builds the authorize URL for an existing customer, carrying the return host in state", async () => {
    vi.spyOn(customerConfig, "loadCustomerConfig").mockResolvedValue({ customer: "acme" } as never);
    const url = new URL((await buildTikTokAuthorizeUrl("acme", "dash.example.com")) as string);
    expect(url.origin + url.pathname).toBe("https://www.tiktok.com/v2/auth/authorize/");
    expect(url.searchParams.get("client_key")).toBe("ck");
    expect(url.searchParams.get("response_type")).toBe("code");
    expect(url.searchParams.get("scope")).toBe("user.info.basic,video.publish,video.upload");
    expect(url.searchParams.get("redirect_uri")).toBe("https://mcp.example.com/oauth/tiktok/callback");
    expect(verifyState(url.searchParams.get("state") as string)).toEqual({ customer: "acme", returnHost: "dash.example.com" });
  });

  it("returns undefined for an unknown customer", async () => {
    vi.spyOn(customerConfig, "loadCustomerConfig").mockResolvedValue(undefined as never);
    expect(await buildTikTokAuthorizeUrl("nobody")).toBeUndefined();
  });

  it("rejects an invalid state without calling TikTok", async () => {
    const fetchMock = mockTikTokFetch();
    const save = vi.spyOn(tokenStore, "saveOAuthToken").mockResolvedValue(undefined);
    const tampered = signState("acme").replace(/^acme/, "other");
    const outcome = redirectOf(await handleTikTokCallback({ code: "c", state: tampered }));
    expect(outcome.result.ok).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });

  it("rejects an expired state", async () => {
    mockTikTokFetch();
    const now = Date.now();
    vi.spyOn(Date, "now").mockReturnValue(now - 11 * 60 * 1000);
    const state = signState("acme");
    vi.spyOn(Date, "now").mockReturnValue(now);
    expect(redirectOf(await handleTikTokCallback({ code: "c", state })).result.ok).toBe(false);
  });

  it("saves the token and redirects back to the starting host on success", async () => {
    const fetchMock = mockTikTokFetch();
    const save = vi.spyOn(tokenStore, "saveOAuthToken").mockResolvedValue(undefined);
    const outcome = redirectOf(await handleTikTokCallback({ code: "the-code", state: signState("acme", "dash.example.com") }));

    expect(outcome).toEqual({
      kind: "redirect",
      result: { ok: true, platform: "tiktok", accountName: "サロン" },
      returnHost: "dash.example.com",
    });
    const form = new URLSearchParams(String(fetchMock.mock.calls[0][1].body));
    expect(form.get("grant_type")).toBe("authorization_code");
    expect(form.get("code")).toBe("the-code");
    expect(form.get("redirect_uri")).toBe("https://mcp.example.com/oauth/tiktok/callback");
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({ platform: "tiktok", customer: "acme", accessToken: "act.1", refreshToken: "rft.1", accountId: "open-1", accountName: "サロン", connectedAt: expect.any(String) }),
    );
  });

  it("does not save when a required scope was not granted", async () => {
    mockTikTokFetch({ ...tokenBody, scope: "user.info.basic,video.upload" });
    const save = vi.spyOn(tokenStore, "saveOAuthToken").mockResolvedValue(undefined);
    const outcome = redirectOf(await handleTikTokCallback({ code: "c", state: signState("acme") }));
    expect(outcome.result).toMatchObject({ ok: false, platform: "tiktok", message: expect.stringContaining("video.publish") });
    expect(save).not.toHaveBeenCalled();
  });

  it("returns a 503 page naming the missing env vars when TikTok is not configured", async () => {
    delete process.env.TIKTOK_CLIENT_KEY;
    delete process.env.TIKTOK_CLIENT_SECRET;
    const page = notConfiguredOutcome();
    expect(page?.status).toBe(503);
    expect(page?.body).toContain("準備中");
    expect(page?.body).toContain("TIKTOK_CLIENT_KEY, TIKTOK_CLIENT_SECRET");

    const fetchMock = mockTikTokFetch();
    const callback = await handleTikTokCallback({ code: "c", state: "x.1.y.z" });
    expect(callback).toEqual({ kind: "page", page });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("is configured when all env vars are set", () => {
    expect(notConfiguredOutcome()).toBeUndefined();
  });

  it("redirects with the reason when the user denied authorization", async () => {
    const outcome = redirectOf(
      await handleTikTokCallback({ error: "access_denied", errorDescription: "user cancelled", state: signState("acme", "dash.example.com") }),
    );
    expect(outcome.result).toMatchObject({ ok: false, message: expect.stringContaining("user cancelled") });
    expect(outcome.returnHost).toBe("dash.example.com");
  });
});
