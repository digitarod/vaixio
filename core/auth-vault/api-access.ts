import { API_TOKEN_PREFIX, findApiTokenId, touchApiToken } from "../db/repositories/api-tokens.js";
import { log } from "../telemetry/logger.js";
import { verifyBearerToken } from "./index.js";

/** unavailable: DBに接続できず、画面で発行したトークンか確かめられない */
export type ApiAccess = "ok" | "denied" | "unavailable";

/**
 * MCP/RESTのBearerトークンの確認（specs/api-settings.md §1）。運営者が環境変数に入れたトークンを先に見るので、
 * そのトークンはDBに接続できない間も使える。
 */
export async function checkApiAccess(slug: string, authorization: string | undefined): Promise<ApiAccess> {
  const token = authorization?.startsWith("Bearer ") ? authorization.slice("Bearer ".length) : undefined;
  if (verifyBearerToken(slug, token)) return "ok";
  if (!token?.startsWith(API_TOKEN_PREFIX) || !process.env.DATABASE_URL) return "denied";
  try {
    const id = await findApiTokenId(slug, token);
    if (!id) return "denied";
    await touchApiToken(id).catch(() => undefined);
    return "ok";
  } catch (err) {
    await log({
      trace_id: "api_access",
      customer: slug,
      phase: "api_access_failed",
      error_code: "UPSTREAM_DOWN",
      message: `${err instanceof Error ? err.message : String(err)} / hint: DATABASE_URL・Postgresの稼働・マイグレーションの適用を確認してください`,
    });
    return "unavailable";
  }
}
