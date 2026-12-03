import { ApiError, request } from "./client";
import { translateApiError } from "../lib/errorMessages";

/**
 * ダッシュボードからのツール実行（POST /dashboard-api/tools/:name）。
 * サーバー側で必ず Router を通るため、許可・dry_run必須・監査ログはAIからの呼び出しと同じ。
 */
export interface ToolResponse<T> {
  ok: true;
  data: T;
  trace_id: string;
}

export function fetchAvailableTools(): Promise<{ tools: string[] }> {
  return request("/tools");
}

export async function callTool<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  const res = await request<ToolResponse<T>>(`/tools/${encodeURIComponent(name)}`, {
    method: "POST",
    body: JSON.stringify(args),
  });
  return res.data;
}

/** ツールのエラーを「何が起きたか＋次にどうするか」の1文にする。 */
export function describeToolError(err: unknown): string {
  if (!(err instanceof ApiError)) return "通信エラーが発生しました。もう一度お試しください";
  const { message, hint } = err.detail ?? {};
  if (!message) return translateApiError(err.code);
  return hint ? `${message}（${hint}）` : message;
}

export interface CreatorInfo {
  creatorNickname?: string;
  creatorUsername?: string;
  creatorAvatarUrl?: string;
  privacyLevelOptions: string[];
  commentDisabled?: boolean;
  duetDisabled?: boolean;
  stitchDisabled?: boolean;
  maxVideoPostDurationSec?: number;
}

export interface ScheduledPost {
  id: string;
  tool_name: string;
  args: Record<string, unknown>;
  scheduled_at: string;
  status: "pending" | "published" | "failed" | "cancelled";
  published_at: string | null;
  error_message: string | null;
}
