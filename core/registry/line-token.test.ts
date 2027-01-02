import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { classifyError } from "../resilience/error-taxonomy.js";
import { getStatelessLineToken } from "./line-token.js";

describe("LINEのトークンの自動発行", () => {
  let respond: () => Response;
  let bodies: string[];
  let id = 1000;
  const SECRET = "channel-secret-value";

  beforeEach(() => {
    vi.useFakeTimers();
    id += 1; // テストの間でメモリの内容を共有しない
    bodies = [];
    respond = () => Response.json({ token_type: "Bearer", access_token: `token-${bodies.length}`, expires_in: 900 });
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      expect(url).toBe("https://api.line.me/oauth2/v3/token");
      bodies.push(String(init.body));
      return respond();
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("同時に呼んでも発行は1回で、期限の2分前までは使い回す", async () => {
    const tokens = await Promise.all([1, 2, 3].map(() => getStatelessLineToken(String(id), SECRET)));
    expect(tokens).toEqual(["token-1", "token-1", "token-1"]);
    expect(bodies).toEqual([`grant_type=client_credentials&client_id=${id}&client_secret=${SECRET}`]);
    vi.advanceTimersByTime(13 * 60 * 1000 - 1);
    expect(await getStatelessLineToken(String(id), SECRET)).toBe("token-1");
    vi.advanceTimersByTime(1);
    expect(await getStatelessLineToken(String(id), SECRET)).toBe("token-2");
  });

  it("シークレットが変わったら使い回さない", async () => {
    await getStatelessLineToken(String(id), SECRET);
    respond = () => new Response("{}", { status: 400 });
    await expect(getStatelessLineToken(String(id), "other")).rejects.toMatchObject({ status: 401 });
  });

  it("失敗は分類でき、覚えず、秘密の値をエラーに含めない", async () => {
    const codeFor = async (next: () => Response) => {
      respond = next;
      const err = await getStatelessLineToken(String(id), SECRET).catch((e: unknown) => e);
      expect(String(err)).not.toContain(SECRET);
      return classifyError(err).code;
    };
    expect(await codeFor(() => Response.json({ error: "invalid_client", secret: SECRET }, { status: 400 }))).toBe("AUTH_EXPIRED");
    expect(await codeFor(() => new Response("", { status: 429 }))).toBe("RATE_LIMITED");
    expect(await codeFor(() => new Response("", { status: 500 }))).toBe("UPSTREAM_DOWN");
    expect(await codeFor(() => Response.json({ nope: 1 }))).toBe("UPSTREAM_DOWN");
    expect(await codeFor(() => { throw new Error(`network ${SECRET}`); })).toBe("UPSTREAM_DOWN");
    respond = () => Response.json({ access_token: "ok", expires_in: 900 });
    expect(await getStatelessLineToken(String(id), SECRET)).toBe("ok");
  });
});
