import { z } from "zod";
import { getOAuthToken, saveOAuthToken } from "../../core/auth-vault/token-store.js";
import type { OAuthTokenRecord, ToolError } from "../../core/domain/schemas.js";

/** NotionのAPIの呼び出しと、連携の更新。 */
const NOTION_VERSION = "2026-12-01";
const apiBase = (): string => process.env.NOTION_API_BASE_URL || "https://api.notion.com/v1";

const TokenResponse = z.object({ access_token: z.string(), refresh_token: z.string().nullish() });
const ErrorBody = z.object({ code: z.string() });

export type NotionCall = (method: string, path: string, body?: unknown) => Promise<Response>;

/** 更新すると更新用の鍵も入れ替わるため、お店ごとに1つずつ更新する。 */
const refreshing = new Map<string, Promise<string>>();

/** トークンの期限は応答に書かれていないため、401が返った時に1回だけ更新してやり直す。 */
export function notionClient(customer: string): NotionCall {
  return async (method, path, body) => {
    const token = await getOAuthToken(customer, "notion");
    if (!token) throw authError("Notionが連携されていません");
    const res = await send(token.accessToken, method, path, body);
    return res.status === 401 ? send(await renew(customer, token.accessToken), method, path, body) : res;
  };
}

function send(accessToken: string, method: string, path: string, body?: unknown): Promise<Response> {
  return fetch(`${apiBase()}${path}`, {
    method,
    signal: AbortSignal.timeout(15_000),
    headers: { Authorization: `Bearer ${accessToken}`, "Notion-Version": NOTION_VERSION, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
}

function renew(customer: string, rejected: string): Promise<string> {
  const running = refreshing.get(customer);
  if (running) return running;
  const next = refresh(customer, rejected).finally(() => refreshing.delete(customer));
  refreshing.set(customer, next);
  return next;
}

async function refresh(customer: string, rejected: string): Promise<string> {
  const token = await getOAuthToken(customer, "notion");
  // ほかの処理が先に更新した、またはお店が連携し直した
  if (token && token.accessToken !== rejected) return token.accessToken;
  if (!token?.refreshToken) throw authError("Notionの連携を更新できません");
  const credentials = Buffer.from(`${requireEnv("NOTION_CLIENT_ID")}:${requireEnv("NOTION_CLIENT_SECRET")}`).toString("base64");
  const res = await fetch(`${apiBase()}/oauth/token`, {
    method: "POST",
    signal: AbortSignal.timeout(10_000),
    headers: { Authorization: `Basic ${credentials}`, "Notion-Version": NOTION_VERSION, "Content-Type": "application/json" },
    body: JSON.stringify({ grant_type: "refresh_token", refresh_token: token.refreshToken }),
  });
  // 一時的な障害を「再連携が必要」と伝えない
  if (res.status >= 500 || res.status === 429) throw Object.assign(new Error(`token refresh failed: ${res.status}`), { status: res.status });
  if (!res.ok) throw authError(`token refresh failed: ${res.status}`);
  const renewed = TokenResponse.parse(await res.json());
  const updated: OAuthTokenRecord = {
    ...token,
    accessToken: renewed.access_token,
    refreshToken: renewed.refresh_token ?? token.refreshToken,
    obtainedAt: new Date().toISOString(),
  };
  await saveOAuthToken(updated);
  return updated.accessToken;
}

/** Notionのエラーの種類だけを残す（お客様の名前が入りうる本文は残さない）。 */
export async function notionError(res: Response): Promise<unknown> {
  const body = ErrorBody.safeParse(await res.json().catch(() => undefined));
  const message = `notion api error (${res.status}): ${body.success ? body.data.code : "unknown"}`;
  if (res.status === 401) return authError(message);
  if (res.status === 403 || res.status === 404) {
    return inputError(message, "Notionの許可画面でこの表を選んでいるか、表が消されていないかを確認し、「連携サービス」から連携し直してください");
  }
  if (res.status === 409) return Object.assign(new Error(message), { status: 503 });
  return Object.assign(new Error(message), { status: res.status });
}

export const inputError = (message: string, hint: string): ToolError => ({ code: "INVALID_INPUT", message, retriable: false, hint });

const authError = (message: string): ToolError => ({
  code: "AUTH_EXPIRED",
  message,
  retriable: false,
  hint: "お店の方に、ダッシュボードの「連携サービス」からNotionを連携し直してもらってください",
});

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} が未設定です`);
  return value;
}
