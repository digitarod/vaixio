import type { Express } from "express";
import { z } from "zod";
import { saveOAuthToken } from "../../core/auth-vault/token-store.js";
import { loadCustomerConfig } from "../../core/registry/customer-config.js";
import { type ConnectResult, invalidStateResult, redirectToConnections, returnHostOf, signState, verifyState } from "./oauth-flow.js";

/**
 * Notion連携（specs/line-reservation.md §7）。使う表は、お店がNotionの許可画面で選ぶ。
 *
 * 必須環境変数: NOTION_CLIENT_ID / NOTION_CLIENT_SECRET / VAIXIO_PUBLIC_BASE_URL / OAUTH_STATE_SECRET
 * 任意: NOTION_REDIRECT_BASE_URL
 */
const PLATFORM = "notion";
const NOTION_VERSION = "2026-12-01";

const TokenResponse = z.object({
  access_token: z.string(),
  refresh_token: z.string().nullish(),
  workspace_id: z.string(),
  workspace_name: z.string().nullish(),
});

export function mountNotionOAuth(app: Express): void {
  app.get("/oauth/notion/start", async (req, res) => {
    const customer = String(req.query.customer ?? "");
    const config = customer ? await loadCustomerConfig(customer) : undefined;
    if (!config) {
      res.status(404).send("unknown customer");
      return;
    }
    const back = returnHostOf(req);
    if (!config.allowed_tools.some((tool) => tool.startsWith(`${PLATFORM}.`))) {
      redirectToConnections(res, failed("この契約では利用できません。担当者にお問い合わせください"), back);
      return;
    }
    if (!process.env.NOTION_CLIENT_ID) {
      redirectToConnections(res, failed("Notion連携の準備が終わっていません。担当者にお問い合わせください"), back);
      return;
    }
    const url = new URL("https://api.notion.com/v1/oauth/authorize");
    url.searchParams.set("client_id", requireEnv("NOTION_CLIENT_ID"));
    url.searchParams.set("redirect_uri", callbackUrl());
    url.searchParams.set("response_type", "code");
    url.searchParams.set("owner", "user");
    url.searchParams.set("state", signState(customer, back));
    res.redirect(url.toString());
  });

  app.get("/oauth/notion/callback", async (req, res) => {
    const verified = verifyState(String(req.query.state ?? ""));
    const code = String(req.query.code ?? "");
    let result: ConnectResult;
    if (req.query.error) result = failed("Notionでの許可がキャンセルされました");
    else if (!code || !verified) result = invalidStateResult(PLATFORM);
    else {
      try {
        result = await connect(verified.customer, code);
      } catch (err) {
        result = failed(`Notionの連携に失敗しました: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    redirectToConnections(res, result, verified?.returnHost);
  });
}

async function connect(customer: string, code: string): Promise<ConnectResult> {
  const credentials = Buffer.from(`${requireEnv("NOTION_CLIENT_ID")}:${requireEnv("NOTION_CLIENT_SECRET")}`).toString("base64");
  const res = await fetch(`${process.env.NOTION_API_BASE_URL || "https://api.notion.com/v1"}/oauth/token`, {
    method: "POST",
    signal: AbortSignal.timeout(15_000),
    headers: { Authorization: `Basic ${credentials}`, "Notion-Version": NOTION_VERSION, "Content-Type": "application/json" },
    body: JSON.stringify({ grant_type: "authorization_code", code, redirect_uri: callbackUrl() }),
  });
  if (!res.ok) throw new Error(`code exchange failed: ${res.status}`);
  const tokens = TokenResponse.parse(await res.json());
  const now = new Date().toISOString();
  const accountName = tokens.workspace_name || "Notion";
  await saveOAuthToken({
    platform: PLATFORM,
    customer,
    accessToken: tokens.access_token,
    ...(tokens.refresh_token ? { refreshToken: tokens.refresh_token } : {}),
    accountId: tokens.workspace_id,
    accountName,
    obtainedAt: now,
    connectedAt: now,
    // 期限は応答に書かれていない。切れていたら、使う時に更新する
    expiresAt: null,
  });
  return { ok: true, platform: PLATFORM, accountName };
}

const failed = (message: string): ConnectResult => ({ ok: false, platform: PLATFORM, message });

function callbackUrl(): string {
  return new URL("/oauth/notion/callback", process.env.NOTION_REDIRECT_BASE_URL || requireEnv("VAIXIO_PUBLIC_BASE_URL")).toString();
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} が未設定です`);
  return value;
}
