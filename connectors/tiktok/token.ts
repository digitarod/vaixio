import { z } from "zod";
import { getOAuthToken, saveOAuthToken } from "../../core/auth-vault/token-store.js";
import type { OAuthTokenRecord, ToolInvocationResult } from "../../core/domain/schemas.js";

/**
 * TikTokのOAuthトークンの取得・更新のみを担う（1ファイル1責務、§7）。
 * 呼び出しの都度期限を確認し、残り10分未満ならrefresh_tokenで更新する（specs/tiktok-connector.md）。
 *
 * TikTokはrefresh_tokenが更新のたびに入れ替わり、古いものは即座に無効になる。
 * 並行して更新すると片方が古いrefresh_tokenを使って失敗し連携が切れるため、
 * 顧客単位でin-processに直列化する（VPS単一インスタンス前提。複数インスタンス化時は要再設計）。
 */
export const TIKTOK_PLATFORM = "tiktok";
const TOKEN_ENDPOINT = "https://open.tiktokapis.com/v2/oauth/token/";
const TOKEN_REFRESH_MARGIN_MS = 10 * 60 * 1000;

const RefreshResponse = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1),
  expires_in: z.number().positive(),
  open_id: z.string().optional(),
});

const locks = new Map<string, Promise<unknown>>();

/** 同じキーの処理を1本ずつ順番に実行する。前の処理が失敗しても後続は実行する。 */
function serialize<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = locks.get(key) ?? Promise.resolve();
  const next = prev.then(fn, fn);
  const tail = next.catch(() => undefined);
  locks.set(key, tail);
  void tail.then(() => {
    if (locks.get(key) === tail) locks.delete(key);
  });
  return next;
}

export function reconnectPath(customer: string): string {
  return `/oauth/tiktok/start?customer=${encodeURIComponent(customer)}`;
}

export function unconnectedError(customer: string): ToolInvocationResult {
  return {
    ok: false,
    error: {
      code: "AUTH_EXPIRED",
      message: `no connected tiktok account for customer ${customer}`,
      retriable: false,
      hint: `顧客がまだTikTokを連携していません。${reconnectPath(customer)} をブラウザで開いて連携してください`,
    },
  };
}

function refreshFailedError(customer: string, message: string): ToolInvocationResult {
  return {
    ok: false,
    error: {
      code: "AUTH_EXPIRED",
      message,
      retriable: false,
      hint: `TikTokトークンの更新に失敗しました。再連携が必要です。${reconnectPath(customer)} をブラウザで開いて連携し直してください`,
    },
  };
}

export async function getConnectedToken(customer: string): Promise<OAuthTokenRecord | undefined> {
  return getOAuthToken(customer, TIKTOK_PLATFORM);
}

/** 有効なトークンレコードを返す（期限間近なら更新・保存してから返す）。失敗時はToolInvocationResult。 */
export function resolveFreshToken(customer: string): Promise<OAuthTokenRecord | ToolInvocationResult> {
  return serialize(customer, async () => {
    const token = await getOAuthToken(customer, TIKTOK_PLATFORM);
    if (!token) return unconnectedError(customer);

    const expiresAt = token.expiresAt ? new Date(token.expiresAt).getTime() : 0;
    if (expiresAt - Date.now() > TOKEN_REFRESH_MARGIN_MS) return token;

    if (!token.refreshToken) {
      return refreshFailedError(customer, `tiktok token for customer ${customer} has no refresh token`);
    }

    let refreshed: z.infer<typeof RefreshResponse>;
    try {
      refreshed = await refreshAccessToken(token.refreshToken);
    } catch (err) {
      return refreshFailedError(customer, err instanceof Error ? err.message : String(err));
    }

    const updated: OAuthTokenRecord = {
      ...token,
      accessToken: refreshed.access_token,
      // 古いrefresh_tokenは即座に無効になるため、必ず新しい値で上書きする
      refreshToken: refreshed.refresh_token,
      obtainedAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + refreshed.expires_in * 1000).toISOString(),
    };
    await saveOAuthToken(updated);
    return updated;
  });
}

async function refreshAccessToken(refreshToken: string): Promise<z.infer<typeof RefreshResponse>> {
  const form = new URLSearchParams({
    client_key: requireEnv("TIKTOK_CLIENT_KEY"),
    client_secret: requireEnv("TIKTOK_CLIENT_SECRET"),
    grant_type: "refresh_token",
    refresh_token: refreshToken,
  });
  const res = await fetch(TOKEN_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: form,
  });
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  // TikTokはエラーを {error, error_description, log_id} で返す（HTTP 200の場合もある）
  if (!res.ok || typeof body.error === "string") {
    throw new Error(
      `tiktok token refresh failed (${res.status}): ${String(body.error ?? "")} ${String(body.error_description ?? "")} log_id=${String(body.log_id ?? "")}`.trim(),
    );
  }
  const parsed = RefreshResponse.safeParse(body);
  if (!parsed.success) throw new Error(`tiktok token refresh returned an unexpected body: ${parsed.error.message}`);
  return parsed.data;
}

export function isToolResult(value: OAuthTokenRecord | ToolInvocationResult): value is ToolInvocationResult {
  return "ok" in value;
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} が未設定です`);
  return value;
}
