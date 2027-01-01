import type { Express } from "express";
import { saveOAuthToken } from "../../core/auth-vault/token-store.js";
import { loadCustomerConfig } from "../../core/registry/customer-config.js";
import { invalidStateResult, redirectToConnections, returnHostOf, signState, verifyState } from "./oauth-flow.js";

/**
 * Googleビジネスプロフィール連携。顧客はここのURLをブラウザで開いてGoogleアカウントで
 * ログインするだけで連携が完了し、Business Profile APIのアクセストークンを直接扱う必要が無い
 * （core/auth-vault/token-store が保存する）。
 *
 * アクセストークンは約1時間で失効するため、`access_type=offline`+`prompt=consent`で
 * 必ずrefresh_tokenを取得する（connectors/google-business-profile/adapter.ts が呼び出しの
 * 都度失効を確認して更新する。specs/google-business-profile-connector.md）。
 *
 * 必須環境変数: GOOGLE_BUSINESS_PROFILE_CLIENT_ID / GOOGLE_BUSINESS_PROFILE_CLIENT_SECRET /
 * VAIXIO_PUBLIC_BASE_URL / OAUTH_STATE_SECRET
 * 任意: GOOGLE_BUSINESS_PROFILE_REDIRECT_BASE_URL（Googleの許可画面に出るドメインを変えたい時の戻り先）
 */
export function mountGoogleBusinessProfileOAuth(app: Express): void {
  app.get("/oauth/google-business-profile/start", async (req, res) => {
    const customer = String(req.query.customer ?? "");
    const config = customer ? await loadCustomerConfig(customer) : undefined;
    if (!config) {
      res.status(404).send("unknown customer");
      return;
    }

    const state = signState(customer, returnHostOf(req));
    const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    url.searchParams.set("client_id", requireEnv("GOOGLE_BUSINESS_PROFILE_CLIENT_ID"));
    url.searchParams.set("redirect_uri", callbackUrl());
    url.searchParams.set("response_type", "code");
    url.searchParams.set("scope", "https://www.googleapis.com/auth/business.manage");
    url.searchParams.set("access_type", "offline");
    url.searchParams.set("prompt", "consent");
    url.searchParams.set("state", state);

    res.redirect(url.toString());
  });

  app.get("/oauth/google-business-profile/callback", async (req, res) => {
    const code = String(req.query.code ?? "");
    const state = String(req.query.state ?? "");
    const verified = verifyState(state);
    const back = verified?.returnHost;
    const platform = "google_business_profile";

    if (req.query.error) {
      const reason = String(req.query.error_description ?? req.query.error);
      redirectToConnections(res, { ok: false, platform, message: `Googleでの許可がキャンセルされました: ${reason}` }, back);
      return;
    }
    if (!code || !verified) {
      redirectToConnections(res, invalidStateResult(platform), back);
      return;
    }
    const { customer } = verified;

    try {
      const tokens = await exchangeCodeForTokens(code);
      if (!tokens.refresh_token) {
        const message =
          "Googleからrefresh_tokenを取得できませんでした。既に一度連携済みのアカウントの場合、Googleアカウントの権限設定からVAIXIOへのアクセスを一度取り消してから再度お試しください。";
        redirectToConnections(res, { ok: false, platform, message }, back);
        return;
      }
      const account = await fetchFirstAccount(tokens.access_token);

      await saveOAuthToken({
        platform: "google_business_profile",
        customer,
        accessToken: tokens.access_token,
        refreshToken: tokens.refresh_token,
        accountId: account.accountId,
        accountName: account.accountName,
        obtainedAt: new Date().toISOString(),
        connectedAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + tokens.expires_in * 1000).toISOString(),
      });

      redirectToConnections(res, { ok: true, platform, accountName: account.accountName ?? account.accountId }, back);
    } catch (err) {
      const message = `Googleビジネスプロフィール連携に失敗しました: ${err instanceof Error ? err.message : String(err)}`;
      redirectToConnections(res, { ok: false, platform, message }, back);
    }
  });
}

/** Googleは許可画面に戻り先のドメインを出すため、他のSNSの戻り先を変えずにここだけ変えられるようにする。 */
function callbackUrl(): string {
  const base = process.env.GOOGLE_BUSINESS_PROFILE_REDIRECT_BASE_URL || requireEnv("VAIXIO_PUBLIC_BASE_URL");
  return new URL("/oauth/google-business-profile/callback", base).toString();
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} が未設定です`);
  return value;
}



async function exchangeCodeForTokens(
  code: string,
): Promise<{ access_token: string; refresh_token?: string; expires_in: number }> {
  const form = new URLSearchParams({
    code,
    client_id: requireEnv("GOOGLE_BUSINESS_PROFILE_CLIENT_ID"),
    client_secret: requireEnv("GOOGLE_BUSINESS_PROFILE_CLIENT_SECRET"),
    redirect_uri: callbackUrl(),
    grant_type: "authorization_code",
  });
  const res = await fetch("https://oauth2.googleapis.com/token", { method: "POST", body: form });
  if (!res.ok) throw new Error(`code exchange failed: ${res.status} ${await res.text()}`);
  return (await res.json()) as { access_token: string; refresh_token?: string; expires_in: number };
}

async function fetchFirstAccount(accessToken: string): Promise<{ accountId: string; accountName?: string }> {
  const res = await fetch("https://mybusinessaccountmanagement.googleapis.com/v1/accounts", {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) throw new Error(`accounts fetch failed: ${res.status} ${await res.text()}`);
  const body = (await res.json()) as { accounts?: { name: string; accountName?: string }[] };
  const first = body.accounts?.[0];
  if (!first) throw new Error("このGoogleアカウントに紐づくビジネスプロフィールが見つかりません");
  return { accountId: first.name.replace(/^accounts\//, ""), accountName: first.accountName };
}
