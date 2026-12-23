import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as tokenStore from "../../core/auth-vault/token-store.js";
import type { OAuthTokenRecord } from "../../core/domain/schemas.js";
import { isToolResult, resolveFreshToken } from "./token.js";

const TOKEN_URL = "https://open.tiktokapis.com/v2/oauth/token/";

function record(overrides: Partial<OAuthTokenRecord> = {}): OAuthTokenRecord {
  return {
    platform: "tiktok",
    customer: "test-customer",
    accessToken: "old-access",
    refreshToken: "old-refresh",
    accountId: "open-id-1",
    accountName: "サンプルサロン",
    obtainedAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    ...overrides,
  };
}

function jsonResponse(status: number, body: unknown) {
  return { ok: status >= 200 && status < 300, status, json: async () => body, text: async () => JSON.stringify(body) };
}

/** token-storeをメモリ上で模倣する（保存した値が次の読み出しに反映される） */
function useMemoryStore(initial: OAuthTokenRecord | undefined) {
  let current = initial;
  vi.spyOn(tokenStore, "getOAuthToken").mockImplementation(async () => current);
  const save = vi.spyOn(tokenStore, "saveOAuthToken").mockImplementation(async (r) => {
    current = r;
  });
  return { save, get: () => current };
}

describe("tiktok token", () => {
  beforeEach(() => {
    process.env.TIKTOK_CLIENT_KEY = "ck";
    process.env.TIKTOK_CLIENT_SECRET = "cs";
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    delete process.env.TIKTOK_CLIENT_KEY;
    delete process.env.TIKTOK_CLIENT_SECRET;
  });

  it("returns AUTH_EXPIRED with a reconnect hint when not connected", async () => {
    useMemoryStore(undefined);
    const result = await resolveFreshToken("test-customer");
    expect(isToolResult(result)).toBe(true);
    if (isToolResult(result) && !result.ok) {
      expect(result.error.code).toBe("AUTH_EXPIRED");
      expect(result.error.hint).toContain("/oauth/tiktok/start?customer=test-customer");
    }
  });

  it("returns the stored token as-is while it is still valid", async () => {
    const { save } = useMemoryStore(record());
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const result = await resolveFreshToken("test-customer");
    expect(isToolResult(result)).toBe(false);
    if (!isToolResult(result)) expect(result.accessToken).toBe("old-access");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });

  it("refreshes when close to expiry and saves the NEW refresh_token", async () => {
    const { save } = useMemoryStore(record({ expiresAt: new Date(Date.now() + 5 * 60 * 1000).toISOString() }));
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse(200, { access_token: "new-access", refresh_token: "new-refresh", expires_in: 7200, open_id: "open-id-1" }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await resolveFreshToken("test-customer");
    expect(isToolResult(result)).toBe(false);
    if (!isToolResult(result)) expect(result.accessToken).toBe("new-access");

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(TOKEN_URL);
    const form = new URLSearchParams(String(init.body));
    expect(form.get("grant_type")).toBe("refresh_token");
    expect(form.get("refresh_token")).toBe("old-refresh");
    expect(form.get("client_key")).toBe("ck");

    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({ accessToken: "new-access", refreshToken: "new-refresh" }),
    );
    const saved = save.mock.calls[0][0];
    // 有効期限はハードコードせず応答のexpires_inから計算する
    const ttl = new Date(saved.expiresAt as string).getTime() - Date.now();
    expect(ttl).toBeGreaterThan(7100 * 1000);
    expect(ttl).toBeLessThanOrEqual(7200 * 1000);
  });

  it("calls the refresh API only once when the same customer is resolved concurrently", async () => {
    const store = useMemoryStore(record({ expiresAt: new Date(Date.now() - 1000).toISOString() }));
    let n = 0;
    const fetchMock = vi.fn().mockImplementation(async () => {
      n += 1;
      await new Promise((r) => setTimeout(r, 20));
      return jsonResponse(200, { access_token: `new-access-${n}`, refresh_token: `new-refresh-${n}`, expires_in: 7200 });
    });
    vi.stubGlobal("fetch", fetchMock);

    const [a, b] = await Promise.all([resolveFreshToken("test-customer"), resolveFreshToken("test-customer")]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(isToolResult(a) || isToolResult(b)).toBe(false);
    if (!isToolResult(a) && !isToolResult(b)) {
      expect(a.accessToken).toBe("new-access-1");
      expect(b.accessToken).toBe("new-access-1");
    }
    expect(store.get()?.refreshToken).toBe("new-refresh-1");
  });

  it("returns AUTH_EXPIRED and does not save when refresh fails", async () => {
    const { save } = useMemoryStore(record({ expiresAt: new Date(Date.now() - 1000).toISOString() }));
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        jsonResponse(400, { error: "invalid_grant", error_description: "refresh token expired", log_id: "LOG123" }),
      ),
    );

    const result = await resolveFreshToken("test-customer");
    expect(isToolResult(result)).toBe(true);
    if (isToolResult(result) && !result.ok) {
      expect(result.error.code).toBe("AUTH_EXPIRED");
      expect(result.error.message).toContain("invalid_grant");
      expect(result.error.message).toContain("LOG123");
      expect(result.error.hint).toContain("/oauth/tiktok/start?customer=test-customer");
    }
    expect(save).not.toHaveBeenCalled();
  });

  it("treats a 200 response with an error field as a failure", async () => {
    useMemoryStore(record({ expiresAt: new Date(Date.now() - 1000).toISOString() }));
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse(200, { error: "invalid_grant", log_id: "L" })));
    const result = await resolveFreshToken("test-customer");
    expect(isToolResult(result) && !result.ok && result.error.code).toBe("AUTH_EXPIRED");
  });

  it("continues serving later calls after a failed refresh", async () => {
    useMemoryStore(record({ expiresAt: new Date(Date.now() - 1000).toISOString() }));
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new Error("network down"))
      .mockResolvedValueOnce(jsonResponse(200, { access_token: "a2", refresh_token: "r2", expires_in: 7200 }));
    vi.stubGlobal("fetch", fetchMock);

    const first = await resolveFreshToken("test-customer");
    const second = await resolveFreshToken("test-customer");
    expect(isToolResult(first)).toBe(true);
    expect(!isToolResult(second) && second.accessToken).toBe("a2");
  });
});
