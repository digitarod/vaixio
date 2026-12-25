import { useEffect, useId, useRef, useState } from "react";
import { describeVideoError, uploadVideo } from "../../api/videos";
import { Alert } from "../ui/Alert";
import { Field } from "../ui/Field";
import { VideoPreview } from "./VideoPreview";

interface VideoSourceProps {
  videoUrl: string;
  maxDurationSec?: number;
  /** 動画ファイルを選べるときの上限。無ければURL入力だけを出す */
  maxUploadBytes?: number;
  onChange: (patch: { videoUrl?: string; videoDurationSec?: number }) => void;
}

const LINK = "self-start text-xs text-brand-700 underline";
const megabytes = (bytes: number): number => Math.round(bytes / 1024 / 1024);

/** 投稿する動画の指定。ファイルを選ぶ（VAIXIOが一時公開する）か、公開済みのURLを入れる。 */
export function VideoSource({ videoUrl, maxDurationSec, maxUploadBytes, onChange }: VideoSourceProps) {
  const [byUrl, setByUrl] = useState(maxUploadBytes === undefined);

  const switchTo = (next: boolean) => {
    setByUrl(next);
    onChange({ videoUrl: "", videoDurationSec: undefined });
  };

  if (!byUrl && maxUploadBytes !== undefined) {
    return (
      <div className="flex flex-col gap-3">
        <VideoFile maxBytes={maxUploadBytes} maxDurationSec={maxDurationSec} onChange={onChange} />
        <button type="button" className={LINK} onClick={() => switchTo(true)}>URLで指定する</button>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-3">
      <Field
        label="動画URL"
        type="url"
        name="videoUrl"
        required
        placeholder="https://digitarod.com/wp-content/uploads/....mp4"
        helperText="TikTokが取りに行ける公開URL（登録済みのドメイン配下）を指定します"
        value={videoUrl}
        onChange={(e) => onChange({ videoUrl: e.target.value, videoDurationSec: undefined })}
      />
      {/^https:\/\/\S+\.\S+$/.test(videoUrl.trim()) && (
        <VideoPreview url={videoUrl.trim()} maxDurationSec={maxDurationSec} onDuration={(sec) => onChange({ videoDurationSec: sec })} />
      )}
      {maxUploadBytes !== undefined && (
        <button type="button" className={LINK} onClick={() => switchTo(false)}>動画ファイルを選ぶ</button>
      )}
    </div>
  );
}

type Upload = { kind: "idle" } | { kind: "sending"; percent: number } | { kind: "done" } | { kind: "failed"; message: string };

function VideoFile({ maxBytes, maxDurationSec, onChange }: { maxBytes: number } & Pick<VideoSourceProps, "maxDurationSec" | "onChange">) {
  const id = useId();
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [upload, setUpload] = useState<Upload>({ kind: "idle" });
  const abort = useRef<AbortController | null>(null);
  // 送信中に他の欄が変わっても、その内容を古い値で上書きしないよう、常に最新の onChange を呼ぶ。
  const latest = useRef(onChange);
  useEffect(() => {
    latest.current = onChange;
  });
  useEffect(() => () => abort.current?.abort(), []);
  useEffect(() => () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
  }, [previewUrl]);

  async function select(file: File) {
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    latest.current({ videoUrl: "", videoDurationSec: undefined });
    if (file.size === 0 || file.size > maxBytes) {
      setPreviewUrl(null);
      setUpload({ kind: "failed", message: `${megabytes(maxBytes)}MBまでの動画を選んでください` });
      return;
    }
    setPreviewUrl(URL.createObjectURL(file));
    setUpload({ kind: "sending", percent: 0 });
    try {
      const onProgress = (ratio: number) => {
        if (!controller.signal.aborted) setUpload({ kind: "sending", percent: Math.floor(ratio * 100) });
      };
      const url = await uploadVideo(file, onProgress, controller.signal);
      if (controller.signal.aborted) return;
      setUpload({ kind: "done" });
      latest.current({ videoUrl: url });
    } catch (err) {
      if (!controller.signal.aborted) setUpload({ kind: "failed", message: describeVideoError(err) });
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <label htmlFor={id} className="text-[13px] font-medium text-[#5c5663]">動画（MP4・MOV、{megabytes(maxBytes)}MBまで）</label>
      <input
        id={id}
        type="file"
        accept="video/mp4,video/quicktime,.mp4,.mov"
        className="text-sm text-[#5c5663] file:mr-4 file:rounded-xl file:border file:border-[#dedbe3] file:bg-white file:px-4 file:py-2.5 file:text-sm file:text-[#211d27]"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void select(file);
        }}
      />
      {upload.kind === "sending" && (
        <div className="flex flex-col gap-1.5">
          <progress className="h-2 w-full max-w-xs accent-brand-600" max={100} value={upload.percent} aria-label="動画の送信状況" />
          <p className="text-xs text-[#7c7683]">動画を送っています… {upload.percent}%（この画面を開いたままにしてください）</p>
        </div>
      )}
      {upload.kind === "done" && <p role="status" className="text-xs text-[#3d3844]">動画の準備ができました</p>}
      {upload.kind === "failed" && <Alert variant="error">{upload.message}</Alert>}
      {previewUrl && (
        <VideoPreview key={previewUrl} url={previewUrl} maxDurationSec={maxDurationSec} onDuration={(sec) => latest.current({ videoDurationSec: sec })} />
      )}
    </div>
  );
}
