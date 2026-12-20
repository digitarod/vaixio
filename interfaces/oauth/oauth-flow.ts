import { createHmac, timingSafeEqual } from "node:crypto";
import type { Request, Response } from "express";
import { parseAllowedHosts } from "../mcp/parse-allowed-hosts.js";

/**
 * OAuth連携フロー共通部品（specs/oauth-connect-redirect.md）。
 * - state: HMAC署名＋10分TTL。連携を開始したホスト（例: vaixio.digitarod.com）を埋め込み、
 *   コールバック（VAIXIO_PUBLIC_BASE_URL側）から開始元のダッシュボードへ戻せるようにする。
 *   ダッシュボードのセッションCookieはホストごとなので、別ホストに戻すとログインし直しになるため。
 * - 結果: 「このタブは閉じて構いません」のテキストではなく `/connections?connected=...` へリダイレクトし、
 *   ダッシュボード側でメッセージを表示する。
 */
const STATE_TTL_MS = 10 * 60 * 1000;

export interface VerifiedState {
  customer: string;
  returnHost?: string;
}

export function signState(customer: string, returnHost?: string): string {
  const hostPart = Buffer.from(returnHost ?? "", "utf8").toString("base64url");
  const payload = `${customer}.${Date.now()}.${hostPart}`;
  return `${payload}.${hmac(payload)}`;
}

export function verifyState(state: string): VerifiedState | undefined {
  const parts = state.split(".");
  if (parts.length !== 4) return undefined;
  const [customer, tsRaw, hostPart, sig] = parts;
  const a = Buffer.from(sig);
  const b = Buffer.from(hmac(`${customer}.${tsRaw}.${hostPart}`));
  if (a.length !== b.length || !timingSafeEqual(a, b)) return undefined;

  const ts = Number(tsRaw);
  if (!customer || !Number.isFinite(ts) || Date.now() - ts > STATE_TTL_MS) return undefined;
  const returnHost = Buffer.from(hostPart, "base64url").toString("utf8");
  return { customer, returnHost: returnHost || undefined };
}

/** 連携を開始したリクエストのホスト。VAIXIO_ALLOWED_HOSTS が設定されていればそれに含まれる場合のみ返す。 */
export function returnHostOf(req: Request): string | undefined {
  const host = req.get("host");
  if (!host) return undefined;
  const allowed = parseAllowedHosts(process.env.VAIXIO_ALLOWED_HOSTS);
  if (allowed && !allowed.includes(host.split(":")[0])) return undefined;
  return host;
}

export type ConnectResult =
  | { ok: true; platform: string; accountName?: string }
  | { ok: false; platform: string; message: string };

/** ダッシュボードの連携ページ（開始元ホスト優先）の結果表示URL。 */
export function connectionsPageUrl(result: ConnectResult, returnHost?: string): string {
  const base = new URL(requireEnv("VAIXIO_PUBLIC_BASE_URL"));
  if (returnHost && isAllowedReturnHost(returnHost)) base.host = returnHost;
  const url = new URL("/connections", base);
  if (result.ok) {
    url.searchParams.set("connected", result.platform);
    if (result.accountName) url.searchParams.set("account", result.accountName);
  } else {
    url.searchParams.set("connect_error", result.platform);
    url.searchParams.set("message", result.message.slice(0, 300));
  }
  return url.toString();
}

/** 同じコールバックを、連携を開始したホストで開き直すURL。許可されていないホストなら undefined。 */
export function callbackUrlOnHost(originalUrl: string, returnHost: string): string | undefined {
  if (!isAllowedReturnHost(returnHost)) return undefined;
  const base = new URL(requireEnv("VAIXIO_PUBLIC_BASE_URL"));
  base.host = returnHost;
  return new URL(originalUrl, base).toString();
}

export function redirectToConnections(res: Response, result: ConnectResult, returnHost?: string): void {
  res.redirect(connectionsPageUrl(result, returnHost));
}

/** stateが不正/期限切れで戻り先が分からない場合も、連携ページ（既定ホスト）に戻して理由を表示する。 */
export function invalidStateResult(platform: string): ConnectResult {
  return { ok: false, platform, message: "連携の有効期限が切れたか、不正なリクエストです。もう一度「連携する」からやり直してください" };
}

function isAllowedReturnHost(host: string): boolean {
  const allowed = parseAllowedHosts(process.env.VAIXIO_ALLOWED_HOSTS);
  return !allowed || allowed.includes(host.split(":")[0]);
}

function hmac(payload: string): string {
  return createHmac("sha256", requireEnv("OAUTH_STATE_SECRET")).update(payload).digest("base64url");
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} が未設定です`);
  return value;
}
