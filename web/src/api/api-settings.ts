import { translateApiError } from "../lib/errorMessages";
import { ApiError, request } from "./client";

/** API設定（specs/api-settings.md）。トークンの全体が返るのは発行した時だけ。 */
export interface ApiToken {
  id: string;
  name: string;
  hint: string;
  createdAt: string;
  lastUsedAt: string | null;
}

export interface ApiSettings {
  customerId: string;
  limit: number;
  managedToken: boolean;
  tokens: ApiToken[];
}

export function fetchApiSettings(): Promise<ApiSettings> {
  return request("/api-settings");
}

export function createApiToken(name: string): Promise<{ token: string; item: ApiToken }> {
  return request("/api-settings/tokens", { method: "POST", body: JSON.stringify({ name }) });
}

export function revokeApiToken(id: string): Promise<void> {
  return request(`/api-settings/tokens/${encodeURIComponent(id)}`, { method: "DELETE" });
}

export function describeApiSettingsError(err: unknown): string {
  return err instanceof ApiError ? translateApiError(err.code) : "通信エラーが発生しました。もう一度お試しください";
}
