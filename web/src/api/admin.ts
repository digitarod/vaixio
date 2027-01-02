import { ApiError, request } from "./client";
import { translateApiError } from "../lib/errorMessages";

/** 管理者画面のAPI（specs/admin-console.md §6）。 */
export type CustomerFeature = "instagram" | "google_business_profile" | "facebook_page" | "tiktok" | "line" | "schedule" | "review_reply" | "reservation" | "notion" | "ai_answer";

export interface AdminCustomer {
  id: string;
  slug: string;
  name: string;
  /** config は設定ファイルのお店。画面からは変更・停止できない */
  managedBy: "dashboard" | "config";
  features: CustomerFeature[];
  suspended: boolean;
  /** ログイン中の管理者が所属するお店 */
  own: boolean;
  users: Array<{ email: string; lastLoginAt: string | null }>;
  invites: Array<{ id: string; expiresAt: string }>;
  connections: string[];
  lineConnected: boolean;
  /** 今月の、AIの自動応答の回数 */
  answersThisMonth?: number;
}

export interface CustomerInput {
  name: string;
  features: CustomerFeature[];
}

const customerPath = (id: string, action = "") => `/admin/customers/${encodeURIComponent(id)}${action}`;

export async function fetchAdminCustomers(): Promise<AdminCustomer[]> {
  return (await request<{ customers: AdminCustomer[] }>("/admin/customers")).customers;
}

export function createCustomer(input: CustomerInput): Promise<{ id: string }> {
  return request("/admin/customers", { method: "POST", body: JSON.stringify(input) });
}

export function updateCustomer(id: string, input: CustomerInput): Promise<void> {
  return request(customerPath(id), { method: "PATCH", body: JSON.stringify(input) });
}

export function setCustomerSuspended(id: string, suspended: boolean): Promise<void> {
  return request(customerPath(id, suspended ? "/suspend" : "/resume"), { method: "POST" });
}

export function createInvite(id: string): Promise<{ token: string; expiresAt: string }> {
  return request(customerPath(id, "/invites"), { method: "POST" });
}

export function cancelInvite(id: string): Promise<void> {
  return request(`/admin/invites/${encodeURIComponent(id)}`, { method: "DELETE" });
}

/** トークンはサーバーに送られない `#` 以降に置く（specs/customer-access.md §1）。 */
export function inviteUrl(token: string): string {
  return `${window.location.origin}/register#invite=${token}`;
}

export function describeAdminError(err: unknown): string {
  return err instanceof ApiError ? translateApiError(err.code) : "通信エラーが発生しました。もう一度お試しください";
}
