import type { Express } from "express";
import { z } from "zod";
import { getOAuthToken, saveOAuthToken } from "../../core/auth-vault/token-store.js";
import { loadCustomerConfig } from "../../core/registry/customer-config.js";
import { type ConnectResult, invalidStateResult, redirectToConnections, returnHostOf, signState, verifyState } from "./oauth-flow.js";

/**
 * Googleカレンダー連携（specs/line-reservation.md §6）。求める権限は「空き時間を見る」と
 * 「VAIXIOが作ったカレンダーを扱う」だけで、普段の予定の中身は読めない。連携した時に「VAIXIO予約」カレンダーを作る。
 *
 * 必須環境変数: GOOGLE_CALENDAR_CLIENT_ID / GOOGLE_CALENDAR_CLIENT_SECRET / VAIXIO_PUBLIC_BASE_URL / OAUTH_STATE_SECRET
 * 任意: GOOGLE_CALENDAR_REDIRECT_BASE_URL
 */
const PLATFORM = "google_calendar";
const SCOPES = ["https://www.googleapis.com/auth/calendar.freebusy", "https://www.googleapis.com/auth/calendar.app.created"];
const CALENDAR_NAME = "VAIXIO予約";

const TokenResponse = z.object({ access_token: z.string(), refresh_token: z.string().optional(), expires_in: z.number(), scope: z.string() });
const Calendar = z.object({ id: z.string().min(1) });

export function mountGoogleCalendarOAuth(app: Express): void {
  app.get("/oauth/google-calendar/start", async (req, res) => {
    const customer = String(req.query.customer ?? "");
    const config = customer ? await loadCustomerConfig(customer) : undefined;
    if (!config) {
      res.status(404).send("unknown customer");
      return;
    }
    const back = returnHostOf(req);
    if (!config.allowed_tools.some((tool) => tool.startsWith(`${PLATFORM}.`))) {
      redirectToConnections(res, { ok: false, platform: PLATFORM, message: "この契約では利用できません。担当者にお問い合わせください" }, back);
      return;
    }
    if (!process.env.GOOGLE_CALENDAR_CLIENT_ID) {
      redirectToConnections(res, { ok: false, platform: PLATFORM, message: "Googleカレンダー連携の準備が終わっていません。担当者にお問い合わせください" }, back);
      return;
    }
    const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    url.searchParams.set("client_id", requireEnv("GOOGLE_CALENDAR_CLIENT_ID"));
    url.searchParams.set("redirect_uri", callbackUrl());
    url.searchParams.set("response_type", "code");
    url.searchParams.set("scope", SCOPES.join(" "));
    url.searchParams.set("access_type", "offline");
    url.searchParams.set("prompt", "consent");
    url.searchParams.set("state", signState(customer, back));
    res.redirect(url.toString());
  });

  app.get("/oauth/google-calendar/callback", async (req, res) => {
    const verified = verifyState(String(req.query.state ?? ""));
    const code = String(req.query.code ?? "");
    let result: ConnectResult;
    if (req.query.error) result = failed("Googleでの許可がキャンセルされました");
    else if (!code || !verified) result = invalidStateResult(PLATFORM);
    else {
      try {
        result = await connect(verified.customer, code);
      } catch (err) {
        result = failed(`Googleカレンダーの連携に失敗しました: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    redirectToConnections(res, result, verified?.returnHost);
  });
}

async function connect(customer: string, code: string): Promise<ConnectResult> {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    body: new URLSearchParams({
      code,
      client_id: requireEnv("GOOGLE_CALENDAR_CLIENT_ID"),
      client_secret: requireEnv("GOOGLE_CALENDAR_CLIENT_SECRET"),
      redirect_uri: callbackUrl(),
      grant_type: "authorization_code",
    }),
  });
  if (!res.ok) throw new Error(`code exchange failed: ${res.status}`);
  const tokens = TokenResponse.parse(await res.json());
  // 許可画面では、権限を1つずつ外せる
  const granted = tokens.scope.split(" ");
  if (!SCOPES.every((scope) => granted.includes(scope))) return failed("許可が足りません。もう一度連携し、Googleの画面で2つの項目の両方にチェックを入れてください");
  if (!tokens.refresh_token) return failed("Googleから連携を続けるための情報を受け取れませんでした。もう一度お試しください");

  const now = new Date();
  await saveOAuthToken({
    platform: PLATFORM,
    customer,
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token,
    accountId: await ensureCalendar(customer, tokens.access_token),
    accountName: CALENDAR_NAME,
    obtainedAt: now.toISOString(),
    connectedAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + tokens.expires_in * 1000).toISOString(),
  });
  return { ok: true, platform: PLATFORM, accountName: CALENDAR_NAME };
}

/** 連携し直した時は、前に作ったカレンダーを使い続ける。別のGoogleアカウントに変えた時などは新しく作る。 */
async function ensureCalendar(customer: string, accessToken: string): Promise<string> {
  const base = process.env.GOOGLE_CALENDAR_API_BASE_URL || "https://www.googleapis.com/calendar/v3";
  const headers = { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" };
  const previous = (await getOAuthToken(customer, PLATFORM))?.accountId;
  if (previous) {
    const existing = await fetch(`${base}/calendars/${encodeURIComponent(previous)}`, { headers });
    if (existing.ok) return previous;
    if (existing.status >= 500 || existing.status === 429) throw new Error(`calendar check failed: ${existing.status}`);
  }
  const created = await fetch(`${base}/calendars`, { method: "POST", headers, body: JSON.stringify({ summary: CALENDAR_NAME, timeZone: "Asia/Tokyo" }) });
  if (!created.ok) throw new Error(`calendar create failed: ${created.status}`);
  return Calendar.parse(await created.json()).id;
}

const failed = (message: string): ConnectResult => ({ ok: false, platform: PLATFORM, message });

function callbackUrl(): string {
  const base = process.env.GOOGLE_CALENDAR_REDIRECT_BASE_URL || requireEnv("VAIXIO_PUBLIC_BASE_URL");
  return new URL("/oauth/google-calendar/callback", base).toString();
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} が未設定です`);
  return value;
}
