import type { z } from "zod";
import { normalizeTikTokError, TikTokToolError } from "./errors.js";

/**
 * TikTok Open API (open.tiktokapis.com) へのPOSTのみを担う薄いクライアント。
 * 応答は `{data, error: {code, message, log_id}}` 形式で、`error.code !== "ok"` は失敗
 * （creator_info/queryはHTTP 200でもエラーを返すことがある）。dataは境界でzod検証する（§8.4）。
 */
export const TIKTOK_API_BASE = "https://open.tiktokapis.com";

export async function tiktokPost<T extends z.ZodTypeAny>(
  path: string,
  accessToken: string,
  body: unknown,
  dataSchema: T,
  customer: string,
): Promise<z.infer<T>> {
  const res = await fetch(`${TIKTOK_API_BASE}${path}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json; charset=UTF-8" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = (await res.json().catch(() => ({}))) as { data?: unknown; error?: { code?: unknown } };

  if (!res.ok || json.error?.code !== "ok") {
    throw new TikTokToolError(normalizeTikTokError(res.status, json, customer));
  }

  const parsed = dataSchema.safeParse(json.data);
  if (!parsed.success) {
    throw new TikTokToolError({
      code: "UNKNOWN",
      message: `unexpected tiktok response for ${path}: ${parsed.error.message}`,
      retriable: false,
      hint: "TikTok APIの応答形式が変わった可能性があります。flight-recorderの記録を確認し、connectors/tiktok のzodスキーマを更新してください",
    });
  }
  return parsed.data;
}
