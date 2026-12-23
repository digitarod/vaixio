import type { Request } from "express";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { connectionsPageUrl, returnHostOf, signState, verifyState } from "./oauth-flow.js";

const reqWithHost = (host?: string) => ({ get: (name: string) => (name === "host" ? host : undefined) }) as unknown as Request;

describe("oauth-flow", () => {
  beforeEach(() => {
    process.env.OAUTH_STATE_SECRET = "state_secret";
    process.env.VAIXIO_PUBLIC_BASE_URL = "https://app.example.com";
    process.env.VAIXIO_ALLOWED_HOSTS = "app.example.com,dash.example.com";
  });

  afterEach(() => {
    vi.restoreAllMocks();
    for (const k of ["OAUTH_STATE_SECRET", "VAIXIO_PUBLIC_BASE_URL", "VAIXIO_ALLOWED_HOSTS"]) delete process.env[k];
  });

  it("round-trips customer and return host through a signed state", () => {
    expect(verifyState(signState("acme", "dash.example.com"))).toEqual({ customer: "acme", returnHost: "dash.example.com" });
    expect(verifyState(signState("acme"))).toEqual({ customer: "acme", returnHost: undefined });
  });

  it("rejects a tampered return host, a bad signature and an expired state", () => {
    const state = signState("acme", "dash.example.com");
    const parts = state.split(".");
    parts[2] = Buffer.from("evil.example.com").toString("base64url");
    expect(verifyState(parts.join("."))).toBeUndefined();
    expect(verifyState(`${state}x`)).toBeUndefined();
    expect(verifyState("acme.1.abc")).toBeUndefined();

    const now = Date.now();
    vi.spyOn(Date, "now").mockReturnValue(now - 11 * 60 * 1000);
    const old = signState("acme");
    vi.spyOn(Date, "now").mockReturnValue(now);
    expect(verifyState(old)).toBeUndefined();
  });

  it("only uses the request host as return host when it is an allowed host", () => {
    expect(returnHostOf(reqWithHost("dash.example.com"))).toBe("dash.example.com");
    expect(returnHostOf(reqWithHost("evil.example.com"))).toBeUndefined();
    delete process.env.VAIXIO_ALLOWED_HOSTS;
    expect(returnHostOf(reqWithHost("localhost:3000"))).toBe("localhost:3000");
  });

  it("builds the connections page URL on the starting host with the result", () => {
    const ok = new URL(connectionsPageUrl({ ok: true, platform: "instagram", accountName: "@salon" }, "dash.example.com"));
    expect(ok.origin + ok.pathname).toBe("https://dash.example.com/connections");
    expect(ok.searchParams.get("connected")).toBe("instagram");
    expect(ok.searchParams.get("account")).toBe("@salon");

    const ng = new URL(connectionsPageUrl({ ok: false, platform: "tiktok", message: "失敗" }));
    expect(ng.origin + ng.pathname).toBe("https://app.example.com/connections");
    expect(ng.searchParams.get("connect_error")).toBe("tiktok");
    expect(ng.searchParams.get("message")).toBe("失敗");
  });

  it("falls back to the public base URL when the return host is not allowed", () => {
    const url = new URL(connectionsPageUrl({ ok: true, platform: "instagram" }, "evil.example.com"));
    expect(url.host).toBe("app.example.com");
  });
});
