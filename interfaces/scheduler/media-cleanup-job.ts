import { expireStaleLineDrafts } from "../../core/db/repositories/line-post-drafts.js";
import { findDuePosts } from "../../core/db/repositories/scheduled-posts.js";
import { deleteMedia, purgeExpiredMedia } from "../../core/media/media-store.js";
import { log } from "../../core/telemetry/logger.js";
import { purgeVideos, VIDEO_ID_IN_URL } from "../media/video-store.js";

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

export async function runMediaCleanup(now = new Date()): Promise<{ expiredDrafts: number; purgedMedia: number; purgedVideos: number }> {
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
  const purgedVideos = await cleanUpVideos(now);
  if (expiredDrafts > 0 || purgedMedia > 0 || purgedVideos > 0) {
    await log({ trace_id: "job_media_cleanup", phase: "media_cleanup", message: `expired_drafts=${expiredDrafts} purged_media=${purgedMedia} purged_videos=${purgedVideos}` });
  }
  return { expiredDrafts, purgedMedia, purgedVideos };
}

/** 画面で選んだ動画。実行待ちの予約が使っているものは残す。予約を確認できない時は何も消さない。 */
async function cleanUpVideos(now: Date): Promise<number> {
  let pending: Awaited<ReturnType<typeof findDuePosts>>;
  try {
    pending = await findDuePosts(new Date("9999-01-01T00:00:00Z"));
  } catch {
    return 0;
  }
  const inUse = pending.flatMap((post) => VIDEO_ID_IN_URL.exec(JSON.stringify(post.args))?.[1] ?? []);
  return purgeVideos(new Set(inUse), now);
}
