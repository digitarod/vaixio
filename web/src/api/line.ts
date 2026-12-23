import { ApiError, request } from "./client";
import { translateApiError } from "../lib/errorMessages";

/** LINE設定のAPI（specs/dashboard-line-settings.md §5）。キーは送るだけで、サーバーからは返ってこない。 */
export type LineTarget = "instagram" | "google_business_profile";

export interface GoogleLocation {
  account_id: string;
  location_id: string;
  name: string;
}

export interface LineOverview {
  available: boolean;
  availableTargets: LineTarget[];
  connected: boolean;
  managedBy: "dashboard" | "config" | "none";
  botName: string | null;
  webhook: { url: string; status: "active" | "inactive" | "other_url" | "unknown" };
  targets: LineTarget[];
  googleLocation: GoogleLocation | null;
  confirm: boolean;
  senders: Array<{ id: string; name: string | null; createdAt: string }>;
}

export interface LineKeysInput {
  channelSecret: string;
  accessToken: string;
  replaceWebhook?: boolean;
}

export function fetchLine(): Promise<LineOverview> {
  return request("/line");
}

export function connectLine(input: LineKeysInput): Promise<LineOverview> {
  return request("/line/connection", {
    method: "PUT",
    body: JSON.stringify({
      channel_secret: input.channelSecret,
      access_token: input.accessToken,
      replace_webhook: input.replaceWebhook ?? false,
    }),
  });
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
