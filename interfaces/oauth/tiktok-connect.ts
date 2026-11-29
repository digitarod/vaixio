import { createHmac, timingSafeEqual } from "node:crypto";
import type { Express } from "express";
import { saveOAuthToken } from "../../core/auth-vault/token-store.js";
import { loadCustomerConfig } from "../../core/registry/customer-config.js";

/**
 * TikTok連携（Login Kit for Web）。顧客は `GET /oauth/tiktok/start?customer=<slug>` を開いて
 * TikTokでログイン・許可するだけで連携が完了する（specs/tiktok-connector.md「認証」）。
 * Web向けLogin KitではPKCEは不要（code_verifierはモバイル/デスクトップのみ）。
 *
 * トークンの更新は connectors/tiktok/token.ts が呼び出しの都度行う（ここでは初回取得のみ）。
 * 必須環境変数: TIKTOK_CLIENT_KEY / TIKTOK_CLIENT_SECRET / VAIXIO_PUBLIC_BASE_URL / OAUTH_STATE_SECRET
 */
const STATE_TTL_MS = 10 * 60 * 1000;
export const TIKTOK_REQUIRED_SCOPES = ["user.info.basic", "video.publish", "video.upload"];
const TOKEN_ENDPOINT = "https://open.tiktokapis.com/v2/oauth/token/";

export interface CallbackOutcome {
  status: number;
  body: string;
}

const REQUIRED_ENV = ["TIKTOK_CLIENT_KEY", "TIKTOK_CLIENT_SECRET", "VAIXIO_PUBLIC_BASE_URL", "OAUTH_STATE_SECRET"];

/** 環境変数が揃っていなければ、利用者向けの503画面を返す（揃っていればundefined）。 */
export function notConfiguredOutcome(): CallbackOutcome | undefined {
  const missing = REQUIRED_ENV.filter((name) => !process.env[name]);
  if (missing.length === 0) return undefined;
  return {
    status: 503,
    body: escapeHtml(
      `TikTok連携はまだ準備中です（サーバー側の設定が完了していません）。しばらくしてから再度お試しください。` +
        `管理者の方へ: 未設定の環境変数 ${missing.join(", ")}`,
    ),
  };
}

export function mountTikTokOAuth(app: Express): void {
  app.get("/oauth/tiktok/start", async (req, res) => {
    const notConfigured = notConfiguredOutcome();
    if (notConfigured) {
      res.status(notConfigured.status).type("html").send(notConfigured.body);
      return;
    }
    const url = await buildTikTokAuthorizeUrl(String(req.query.customer ?? ""));
    if (!url) {
      res.status(404).send("unknown customer");
      return;
    }
    res.redirect(url);
  });

  app.get("/oauth/tiktok/callback", async (req, res) => {
    const outcome = await handleTikTokCallback({
      code: req.query.code ? String(req.query.code) : undefined,
      state: req.query.state ? String(req.query.state) : undefined,
      error: req.query.error ? String(req.query.error) : undefined,
      errorDescription: req.query.error_description ? String(req.query.error_description) : undefined,
    });
    res.status(outcome.status).type("html").send(outcome.body);
  });
}

/** 既存顧客ならTikTokの認可URLを返す。未知の顧客ならundefined。 */
export async function buildTikTokAuthorizeUrl(customer: string): Promise<string | undefined> {
  const config = customer ? await loadCustomerConfig(customer) : undefined;
  if (!config) return undefined;

  const url = new URL("https://www.tiktok.com/v2/auth/authorize/");
  url.searchParams.set("client_key", requireEnv("TIKTOK_CLIENT_KEY"));
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", TIKTOK_REQUIRED_SCOPES.join(","));
  url.searchParams.set("redirect_uri", callbackUrl());
  url.searchParams.set("state", signState(customer));
  return url.toString();
}

export async function handleTikTokCallback(query: {
  code?: string;
  state?: string;
  error?: string;
  errorDescription?: string;
}): Promise<CallbackOutcome> {
  const notConfigured = notConfiguredOutcome();
  if (notConfigured) return notConfigured;
  if (query.error) {
    return { status: 400, body: escapeHtml(`TikTokでの許可がキャンセルされました: ${query.errorDescription ?? query.error}`) };
  }
  const customer = query.state ? verifyState(query.state) : undefined;
  if (!query.code || !customer) return { status: 400, body: "invalid or expired oauth state" };

  try {
    const tokens = await exchangeCodeForTokens(query.code);
    const granted = tokens.scope.split(",").map((s) => s.trim());
    const missing = TIKTOK_REQUIRED_SCOPES.filter((s) => !granted.includes(s));
    if (missing.length > 0) {
      return {
        status: 400,
        body: escapeHtml(
          `必要な権限（${missing.join(", ")}）が許可されなかったため、連携を保存しませんでした。` +
            `/oauth/tiktok/start?customer=${customer} を開き、すべての権限を許可して連携し直してください。`,
        ),
      };
    }

    const displayName = await fetchDisplayName(tokens.access_token);
    await saveOAuthToken({
      platform: "tiktok",
      customer,
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token,
      accountId: tokens.open_id,
      accountName: displayName,
      obtainedAt: new Date().toISOString(),
      // 寿命はハードコードせず応答のexpires_inから計算する
      expiresAt: new Date(Date.now() + tokens.expires_in * 1000).toISOString(),
    });
    return { status: 200, body: escapeHtml(`TikTok「${displayName ?? tokens.open_id}」を ${customer} に連携しました。このタブは閉じて構いません。`) };
  } catch (err) {
    return { status: 502, body: escapeHtml(`TikTok連携に失敗しました: ${err instanceof Error ? err.message : String(err)}`) };
  }
}

interface TokenResponse {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  open_id: string;
  scope: string;
}

async function exchangeCodeForTokens(code: string): Promise<TokenResponse> {
  const form = new URLSearchParams({
    client_key: requireEnv("TIKTOK_CLIENT_KEY"),
    client_secret: requireEnv("TIKTOK_CLIENT_SECRET"),
    code,
    grant_type: "authorization_code",
    redirect_uri: callbackUrl(),
  });
  const res = await fetch(TOKEN_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: form,
  });
  const body = (await res.json().catch(() => ({}))) as Partial<TokenResponse> & Record<string, unknown>;
  if (!res.ok || typeof body.error === "string" || !body.access_token || !body.refresh_token || !body.open_id) {
    throw new Error(`code exchange failed (${res.status}): ${String(body.error ?? "")} ${String(body.error_description ?? "")} log_id=${String(body.log_id ?? "")}`);
  }
  return {
    access_token: body.access_token,
    refresh_token: body.refresh_token,
    open_id: body.open_id,
    expires_in: Number(body.expires_in),
    scope: String(body.scope ?? ""),
  };
}

async function fetchDisplayName(accessToken: string): Promise<string | undefined> {
  const res = await fetch("https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name,avatar_url", {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const body = (await res.json().catch(() => ({}))) as { data?: { user?: { display_name?: string } }; error?: { code?: string } };
  if (!res.ok || (body.error?.code && body.error.code !== "ok")) {
    throw new Error(`user info fetch failed: ${res.status} ${JSON.stringify(body.error ?? {})}`);
  }
  return body.data?.user?.display_name;
}

function callbackUrl(): string {
  return new URL("/oauth/tiktok/callback", requireEnv("VAIXIO_PUBLIC_BASE_URL")).toString();
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} が未設定です`);
  return value;
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);
}

export function signState(customer: string): string {
  const payload = `${customer}.${Date.now()}`;
  const sig = createHmac("sha256", requireEnv("OAUTH_STATE_SECRET")).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}

function verifyState(state: string): string | undefined {
  const parts = state.split(".");
  if (parts.length !== 3) return undefined;
  const [customer, tsRaw, sig] = parts;
  const expected = createHmac("sha256", requireEnv("OAUTH_STATE_SECRET")).update(`${customer}.${tsRaw}`).digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return undefined;
  const ts = Number(tsRaw);
  if (!Number.isFinite(ts) || Date.now() - ts > STATE_TTL_MS) return undefined;
  return customer;
}
