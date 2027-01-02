import { ApiError, request } from "./client";
import { translateApiError } from "../lib/errorMessages";

/** LINE設定のAPI（specs/dashboard-line-settings.md §5）。キーの全体が返るのは revealLineKeys だけ。 */
export type LineTarget = "instagram" | "google_business_profile";

export interface GoogleLocation {
  account_id: string;
  location_id: string;
  name: string;
}

export type LineEventKind = "message" | "postback" | "friend" | "other";

export interface LineDestinationInput {
  name: string;
  url: string;
  kinds: LineEventKind[];
  includeStaff: boolean;
  enabled: boolean;
}

export interface LineDestination extends LineDestinationInput {
  id: string;
  last: { ok: boolean; detail: string; at: string } | null;
}

export interface LineOverview {
  available: boolean;
  availableTargets: LineTarget[];
  connected: boolean;
  managedBy: "dashboard" | "config" | "none";
  /** auto: トークンをVAIXIOが発行する。manual: 以前に登録した長期トークンを使っている */
  tokenMode: "auto" | "manual" | null;
  botName: string | null;
  webhook: { url: string; status: "active" | "inactive" | "other_url" | "unknown" };
  targets: LineTarget[];
  googleLocation: GoogleLocation | null;
  confirm: boolean;
  senders: Array<{ id: string; name: string | null; createdAt: string }>;
  destinations: LineDestination[];
  /** 口コミの返信（specs/review-reply.md §6） */
  reviews: { available: boolean; enabled: boolean; ai: boolean; checkedAt: string | null; error: string | null };
}

export interface LineKeysInput {
  channelId: string;
  channelSecret: string;
  /** 今と違うアカウントへの切り替えを確認済み */
  switchAccount?: boolean;
  replaceWebhook?: boolean;
  /** 切り替える前のWebhook URLを転送先に加える */
  keepExisting?: boolean;
}

export function fetchLine(): Promise<LineOverview> {
  return request("/line");
}

export function connectLine(input: LineKeysInput): Promise<LineOverview> {
  return request("/line/connection", {
    method: "PUT",
    body: JSON.stringify({
      channel_id: input.channelId,
      channel_secret: input.channelSecret,
      switch_account: input.switchAccount ?? false,
      replace_webhook: input.replaceWebhook ?? false,
      keep_existing: input.keepExisting ?? false,
    }),
  });
}

export interface LineKeysInfo {
  customerId: string;
  basicId: string | null;
  channelId: string | null;
  channelSecretHint: string;
  /** トークンを自動で発行している時は null */
  accessTokenHint: string | null;
  canReveal: boolean;
}

export interface LineKeys {
  channelSecret: string;
  accessToken: string | null;
}

export function fetchLineKeys(): Promise<LineKeysInfo> {
  return request("/line/keys");
}

/** ログインのパスワードを確認できた時だけ、キーの全体が返る（§7）。 */
export function revealLineKeys(password: string): Promise<LineKeys> {
  return request("/line/keys/reveal", { method: "POST", body: JSON.stringify({ password }) });
}

export function disconnectLine(): Promise<void> {
  return request("/line/connection", { method: "DELETE" });
}

export function saveLineSettings(input: {
  targets: LineTarget[];
  googleLocation: GoogleLocation | null;
  confirm: boolean;
}): Promise<LineOverview> {
  return request("/line/settings", {
    method: "PUT",
    body: JSON.stringify({ targets: input.targets, google_location: input.googleLocation, confirm: input.confirm }),
  });
}

export function saveReviewNotice(enabled: boolean): Promise<LineOverview> {
  return request("/line/reviews", { method: "PUT", body: JSON.stringify({ enabled }) });
}

export async function fetchGoogleLocations(): Promise<GoogleLocation[]> {
  const { locations } = await request<{ locations: Array<{ accountId: string; locationId: string; name: string }> }>("/line/locations");
  return locations.map((l) => ({ account_id: l.accountId, location_id: l.locationId, name: l.name }));
}

export function issueSenderCode(): Promise<{ code: string; expiresAt: string }> {
  return request("/line/sender-code", { method: "POST" });
}

export function removeSender(id: string): Promise<void> {
  return request(`/line/senders/${encodeURIComponent(id)}`, { method: "DELETE" });
}

export function describeLineError(err: unknown): string {
  if (!(err instanceof ApiError)) return "通信エラーが発生しました。もう一度お試しください";
  if (err.code === "INVALID_INPUT" && err.detail?.message) return err.detail.message;
  return translateApiError(err.code);
}

/** 通知の転送先（specs/line-webhook-forwarding.md §6）。 */
const destinationBody = (input: LineDestinationInput) =>
  JSON.stringify({ name: input.name, url: input.url, kinds: input.kinds, include_staff: input.includeStaff, enabled: input.enabled });

export function addDestination(input: LineDestinationInput): Promise<LineOverview> {
  return request("/line/destinations", { method: "POST", body: destinationBody(input) });
}

export function updateDestination(id: string, input: LineDestinationInput): Promise<LineOverview> {
  return request(`/line/destinations/${encodeURIComponent(id)}`, { method: "PUT", body: destinationBody(input) });
}

export function removeDestination(id: string): Promise<void> {
  return request(`/line/destinations/${encodeURIComponent(id)}`, { method: "DELETE" });
}

export function testDestination(id: string): Promise<{ ok: boolean; detail: string }> {
  return request(`/line/destinations/${encodeURIComponent(id)}/test`, { method: "POST" });
}

export function describeForwardResult({ ok, detail }: { ok: boolean; detail: string }): string {
  if (ok) return "届きました";
  if (detail === "timeout") return "10秒以内に応答がありませんでした";
  if (detail === "blocked_address") return "このURLには送れません。URLを確認してください";
  if (detail === "busy") return "転送先の応答が遅く、一部の通知を送れませんでした";
  if (detail === "http_401" || detail === "http_403") {
    return "転送先に拒否されました。転送先に登録したチャネルシークレットが、このLINEと同じか確認してください";
  }
  if (detail === "http_404") return "転送先が見つかりませんでした。URLを確認してください";
  if (detail.startsWith("http_")) return `転送先がエラーを返しました（${detail.slice(5)}）`;
  return "転送先につながりませんでした。URLを確認してください";
}
