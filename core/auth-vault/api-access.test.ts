import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const find = vi.hoisted(() => vi.fn());
const touch = vi.hoisted(() => vi.fn());
vi.mock("../db/repositories/api-tokens.js", () => ({ API_TOKEN_PREFIX: "vaixio_", findApiTokenId: find, touchApiToken: touch }));
vi.mock("../telemetry/logger.js", () => ({ log: vi.fn(async () => undefined) }));

import { checkApiAccess } from "./api-access.js";

describe("checkApiAccess", () => {
  beforeEach(() => {
    vi.stubEnv("VAULT__SHOP__MCP_TOKEN", "operator-token");
    vi.stubEnv("DATABASE_URL", "postgres://unused");
    find.mockReset().mockRejectedValue(new Error("db down"));
    touch.mockReset().mockResolvedValue(undefined);
  });
  afterEach(() => vi.unstubAllEnvs());

  it("環境変数のトークンは、DBを見ずに通す", async () => {
    expect(await checkApiAccess("shop", "Bearer operator-token")).toBe("ok");
    expect(find).not.toHaveBeenCalled();
  });

  it("形式の違うトークン・ヘッダー無しは、DBを見ずに断る", async () => {
    for (const header of [undefined, "Bearer ", "Basic vaixio_x", "Bearer guess"]) expect(await checkApiAccess("shop", header)).toBe("denied");
    expect(find).not.toHaveBeenCalled();
  });

  it("DB障害は、トークンの間違いとは区別する", async () => {
    expect(await checkApiAccess("shop", "Bearer vaixio_x")).toBe("unavailable");
  });

  it("使った日時を残せなくても通す", async () => {
    find.mockResolvedValue("id");
    touch.mockRejectedValue(new Error("db down"));
    expect(await checkApiAccess("shop", "Bearer vaixio_x")).toBe("ok");
  });
});
