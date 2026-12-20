import { expireStaleLineDrafts } from "../../core/db/repositories/line-post-drafts.js";
import { deleteMedia, purgeExpiredMedia } from "../../core/media/media-store.js";
import { log } from "../../core/telemetry/logger.js";

const CHECK_INTERVAL_MS = 60 * 60 * 1000;

/**
 * 一時メディアと下書きの後片付け（specs/line-image-crosspost.md §9）。1時間おき。
 * - 24時間を過ぎた未確定の下書きを expired にし、その画像を即削除する
 * - 期限切れの画像ファイルを削除する（投稿済みは投稿から24時間、上限7日）
 * DB未接続でも画像の削除は続ける。プロセスは落とさない。
 */
export function startMediaCleanupJob(): NodeJS.Timeout {
  const run = (): void => {
    runMediaCleanup().catch((err) => {
      void log({
        trace_id: "job_media_cleanup",
        phase: "job_failed",
        error_code: "UNKNOWN",
        message: err instanceof Error ? err.message : String(err),
      });
    });
  };
  run();
  return setInterval(run, CHECK_INTERVAL_MS);
}

export async function runMediaCleanup(now = new Date()): Promise<{ expiredDrafts: number; purgedMedia: number }> {
  let expiredDrafts = 0;
  try {
    const expired = await expireStaleLineDrafts(now);
    expiredDrafts = expired.length;
    for (const draft of expired) {
      await Promise.all(draft.media.map((m) => deleteMedia(m.media_id)));
    }
  } catch {
    // DATABASE_URL未設定/DB未接続: 下書きの期限処理だけスキップする
  }
  const purgedMedia = await purgeExpiredMedia(now);
  if (expiredDrafts > 0 || purgedMedia > 0) {
    await log({ trace_id: "job_media_cleanup", phase: "media_cleanup", message: `expired_drafts=${expiredDrafts} purged_media=${purgedMedia}` });
  }
  return { expiredDrafts, purgedMedia };
}
