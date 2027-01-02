import { z } from "zod";
import { getOAuthToken, saveOAuthToken } from "../../core/auth-vault/token-store.js";
import type { OAuthTokenRecord, ToolError } from "../../core/domain/schemas.js";

/** アクセストークンの取得と更新（約1時間で切れるため、呼び出しの都度確かめる）。 */
const REFRESH_MARGIN_MS = 5 * 60 * 1000;
const TokenResponse = z.object({ access_token: z.string(), expires_in: z.number() });

/** 連携していない・更新できない時は AUTH_EXPIRED の ToolError を投げる。 */
export async function connectedToken(customer: string): Promise<OAuthTokenRecord> {
  const token = await getOAuthToken(customer, "google_calendar");
  if (!token) throw authError("Googleカレンダーが連携されていません");
  const expiresAt = token.expiresAt ? new Date(token.expiresAt).getTime() : 0;
  if (expiresAt - Date.now() > REFRESH_MARGIN_MS) return token;
  if (!token.refreshToken) throw authError("Googleカレンダーの連携を更新できません");

  const res = await fetch(process.env.GOOGLE_OAUTH_TOKEN_URL || "https://oauth2.googleapis.com/token", {
    method: "POST",
    signal: AbortSignal.timeout(8_000),
    body: new URLSearchParams({
      client_id: requireEnv("GOOGLE_CALENDAR_CLIENT_ID"),
      client_secret: requireEnv("GOOGLE_CALENDAR_CLIENT_SECRET"),
      grant_type: "refresh_token",
      refresh_token: token.refreshToken,
    }),
  });
  // 一時的な障害を「再連携が必要」と伝えない
  if (res.status >= 500 || res.status === 429) throw Object.assign(new Error(`token refresh failed: ${res.status}`), { status: res.status });
  if (!res.ok) throw authError(`token refresh failed: ${res.status}`);
  const refreshed = TokenResponse.parse(await res.json());
  const updated: OAuthTokenRecord = {
    ...token,
    accessToken: refreshed.access_token,
    obtainedAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + refreshed.expires_in * 1000).toISOString(),
  };
  await saveOAuthToken(updated);
  return updated;
}

function authError(message: string): ToolError {
  return { code: "AUTH_EXPIRED", message, retriable: false, hint: "お店の方に、ダッシュボードの「連携サービス」からGoogleカレンダーを連携し直してもらってください" };
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} が未設定です`);
  return value;
}
