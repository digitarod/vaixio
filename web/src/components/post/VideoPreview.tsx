import { useState } from "react";

interface VideoPreviewProps {
  url: string;
  /** tiktok.creator.info の動画の最大秒数。超えていたら警告する */
  maxDurationSec?: number;
  /** 動画の長さ（秒）を読み取れたときに呼ぶ（長さ超過で投稿を止めるため親に渡す） */
  onDuration?: (sec: number) => void;
}

/** 投稿前に動画そのものを見せる（TikTokのガイドライン: 投稿内容をプレビューできること）。 */
export function VideoPreview({ url, maxDurationSec, onDuration }: VideoPreviewProps) {
  const [duration, setDuration] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  const tooLong = duration !== null && maxDurationSec !== undefined && duration > maxDurationSec;

  return (
    <div className="flex flex-col gap-2">
      {failed ? (
        <p className="text-xs text-amber-700">この動画をブラウザで再生できませんでした。動画の形式（URLの場合はURLも）を確認してください。</p>
      ) : (
        <video
          key={url}
          src={url}
          controls
          preload="metadata"
          aria-label="投稿する動画のプレビュー"
          className="max-h-[420px] w-full max-w-xs rounded-xl bg-black"
          onLoadedMetadata={(e) => {
            const sec = e.currentTarget.duration;
            setDuration(sec);
            if (Number.isFinite(sec)) onDuration?.(sec);
          }}
          onError={() => setFailed(true)}
        />
      )}
      {tooLong && (
        <p className="text-xs text-red-600">
          動画の長さ（{Math.round(duration ?? 0)}秒）が、このアカウントで投稿できる上限（{maxDurationSec}秒）を超えているため投稿できません。
        </p>
      )}
    </div>
  );
}
