import { z } from "zod";
import type { ToolInvocationResult } from "../../core/domain/schemas.js";
import { sniffImage } from "../../core/media/image-info.js";
import { publicMediaUrl, saveMedia } from "../../core/media/media-store.js";
import type { ConnectorContext } from "../../core/ports/connector.js";
import { resolveLineAccessToken } from "../../core/registry/line-connection.js";

/**
 * line.content.save: LINEで受け取った画像をContent APIで取得し、一時メディアストアに保存して
 * Instagram/GBPが取りに来られる公開URLを返す（specs/line-image-crosspost.md §4）。
 */
const LINE_DATA_API_BASE = "https://api-data.line.me/v2/bot";
const MAX_BYTES = 10 * 1024 * 1024;
const DEFAULT_TTL_MINUTES = 48 * 60;

export const ContentSaveArgs = z.object({
  message_id: z.string().regex(/^[0-9]+$/),
  ttl_minutes: z.number().int().min(1).max(7 * 24 * 60).optional(),
});

export async function saveContent(
  args: z.infer<typeof ContentSaveArgs>,
  ctx: ConnectorContext,
): Promise<ToolInvocationResult> {
  const token = await resolveLineAccessToken(ctx.customer);
  const res = await fetch(`${LINE_DATA_API_BASE}/message/${args.message_id}/content`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (res.status === 404) {
    return invalid(`content not found for message ${args.message_id}`, "画像の保存期間が過ぎたか、message_idが誤っています。もう一度LINEで送ってもらってください");
  }
  if (!res.ok) {
    throw Object.assign(new Error(`line content api error (${res.status}): ${await res.text().catch(() => "")}`), {
      status: res.status,
    });
  }

  const declaredLength = Number(res.headers.get("content-length") ?? "0");
  if (declaredLength > MAX_BYTES) return tooLarge(declaredLength);
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.byteLength > MAX_BYTES) return tooLarge(bytes.byteLength);

  // §8.4: 外部APIの応答は境界で検証する。Content-Typeではなく実バイトで形式を判定する。
  const info = sniffImage(bytes);
  if (!info) {
    return invalid(
      `unsupported content type: ${res.headers.get("content-type") ?? "unknown"}`,
      "対応しているのはJPEG/PNGの画像のみです（動画・その他のファイルは投稿できません）",
    );
  }

  const { mediaId, expiresAt } = await saveMedia({
    customer: ctx.customer,
    bytes,
    contentType: info.contentType,
    ttlMs: (args.ttl_minutes ?? DEFAULT_TTL_MINUTES) * 60 * 1000,
  });

  return {
    ok: true,
    data: {
      media_id: mediaId,
      url: publicMediaUrl(mediaId),
      content_type: info.contentType,
      bytes: bytes.byteLength,
      width: info.width,
      height: info.height,
      expires_at: expiresAt.toISOString(),
    },
  };
}

function tooLarge(size: number): ToolInvocationResult {
  return invalid(`content too large: ${size} bytes`, "1枚あたり10MBまでです。画像を小さくして送り直してください");
}

function invalid(message: string, hint: string): ToolInvocationResult {
  return { ok: false, error: { code: "INVALID_INPUT", message, retriable: false, hint } };
}
