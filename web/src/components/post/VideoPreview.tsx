import { useState } from "react";

interface VideoPreviewProps {
  url: string;
  /** tiktok.creator.info の動画の最大秒数。超えていたら警告する */
  maxDurationSec?: number;
}

/** 投稿前に動画そのものを見せる（TikTokのガイドライン: 投稿内容をプレビューできること）。 */
export function VideoPreview({ url, maxDurationSec }: VideoPreviewProps) {
  const [duration, setDuration] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  const tooLong = duration !== null && maxDurationSec !== undefined && duration > maxDurationSec;

  return (
    <div className="flex flex-col gap-2">
      {failed ? (
        <p className="text-xs text-amber-700">この動画をブラウザで再生できませんでした。URLが正しいか確認してください。</p>
      ) : (
        <video
          key={url}
          src={url}
          controls
          preload="metadata"
          aria-label="投稿する動画のプレビュー"
          className="max-h-[420px] w-full max-w-xs rounded-xl bg-black"
          onLoadedMetadata={(e) => setDuration(e.currentTarget.duration)}
          onError={() => setFailed(true)}
        />
      )}
      {tooLong && (
        <p className="text-xs text-red-600">
          動画の長さ（{Math.round(duration ?? 0)}秒）が、このアカウントで投稿できる上限（{maxDurationSec}秒）を超えています。
        </p>
      )}
    </div>
  );
}
