import { markScheduledPostFailed } from "../../core/db/repositories/scheduled-posts.js";
import type { Router } from "../../core/router/index.js";
import { log } from "../../core/telemetry/logger.js";

/** 実行からの経過時間ではなく、前の確認からの待ち時間。合計でおよそ10分。 */
const CHECK_DELAYS_MS = [15_000, 45_000, 60_000, 180_000, 300_000];
const DELIVERED = new Set(["SEND_TO_USER_INBOX", "PUBLISH_COMPLETE"]);

export interface ExecutedPost {
  id: string;
  customerSlug: string;
  toolName: string;
}

/**
 * 予約したTikTok投稿が本当に届いたかを確かめ、TikTokが失敗と返したら予約を failed に直す（specs/scheduled-posts.md）。
 * publish_id は確認の間だけメモリに持ち、DBにもログにも残さない。再起動で確認が途切れた時は published のままになる。
 */
export async function confirmTikTokDelivery(router: Router, post: ExecutedPost, data: unknown, traceId: string): Promise<void> {
  const publishId = post.toolName === "tiktok.post.create" ? stringField(data, "publish_id") : undefined;
  if (!publishId) return;

  for (const delay of CHECK_DELAYS_MS) {
    await new Promise((resolve) => setTimeout(resolve, delay).unref());
    const result = await router
      .handleToolCall({ toolName: "tiktok.post.status", args: { publish_id: publishId }, customer: post.customerSlug, traceId })
      .catch(() => undefined);
    // 確認できなかっただけなら、次の回にもう一度確かめる
    if (!result?.ok) continue;
    const status = stringField(result.data, "status");
    if (status && DELIVERED.has(status)) return;
    if (status === "FAILED") {
      const reason = `TikTokが動画を取り込めませんでした（${stringField(result.data, "fail_reason") ?? "理由なし"}）`;
      await markScheduledPostFailed(post.id, reason);
      await record(post, traceId, "scheduled_post_failed", "UPSTREAM_DOWN", `${reason} / hint: 動画の形式・長さと、動画URLを外から開けるかを確認してください`);
      return;
    }
  }
  await record(post, traceId, "scheduled_post_unconfirmed", null, "10分以内に結果が出ませんでした");
}

async function record(post: ExecutedPost, traceId: string, phase: string, errorCode: "UPSTREAM_DOWN" | null, message: string): Promise<void> {
  await log({ trace_id: traceId, customer: post.customerSlug, tool: post.toolName, phase, error_code: errorCode, message });
}

function stringField(data: unknown, key: string): string | undefined {
  const value = typeof data === "object" && data !== null ? (data as Record<string, unknown>)[key] : undefined;
  return typeof value === "string" ? value : undefined;
}
