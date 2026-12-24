import { useEffect, useId, useRef, useState } from "react";
import type { FormEvent } from "react";
import { ApiError } from "../../api/client";
import {
  describePhotoError, type PhotoPostInput, type PhotoPostOutcome, type PhotoTarget, type PhotoTargetOption, type ShopLocation, submitPhotoPost, uploadPhoto,
} from "../../api/photos";
import { PhotoFileError, preparePhoto } from "../../lib/photo-file";
import { Alert } from "../ui/Alert";
import { Button } from "../ui/Button";
import { Card } from "../ui/Card";
import { captionLimit, describePlan, failureReason, MAX_PHOTOS, remainingTargets, type SelectedPhoto, TARGET_LABELS, validatePhotoPost } from "./photo-post";
import { PhotoPicker } from "./PhotoPicker";
import { PhotoResults } from "./PhotoResults";
import { PhotoTargets } from "./PhotoTargets";

const LOST_CONNECTION = "通信が切れたため、結果を確認できませんでした。投稿済みのことがあるので、先に投稿先を確かめてください。";

/** 「内容を確認」(dry_run) →「投稿する」の2段階。入力を変えたら確認をやり直す（specs/dashboard-photo-post.md §1）。 */
export function PhotoPostForm({ options }: { options: PhotoTargetOption[] }) {
  const captionId = useId();
  const [photos, setPhotos] = useState<SelectedPhoto[]>([]);
  const [caption, setCaption] = useState("");
  const [targets, setTargets] = useState<PhotoTarget[]>(options.filter((o) => o.connected).map((o) => o.target));
  const [location, setLocation] = useState<ShopLocation | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [outcome, setOutcome] = useState<PhotoPostOutcome | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);

  const previewUrls = useRef<string[]>([]);
  useEffect(() => () => previewUrls.current.forEach((url) => URL.revokeObjectURL(url)), []);

  const input: PhotoPostInput = { photoIds: photos.map((p) => p.id), caption, targets, location };

  function edited() {
    setConfirming(false);
    setOutcome(null);
    setError(null);
  }

  async function addPhotos(files: File[]) {
    if (files.length === 0) return;
    edited();
    const room = MAX_PHOTOS - photos.length;
    setUploading(true);
    try {
      for (const file of files.slice(0, room)) {
        const { blob, width, height } = await preparePhoto(file);
        const { id } = await uploadPhoto(blob);
        const previewUrl = URL.createObjectURL(blob);
        previewUrls.current.push(previewUrl);
        setPhotos((current) => [...current, { id, previewUrl, width, height }]);
      }
      if (files.length > room) setError(`写真は${MAX_PHOTOS}枚までです。はじめの${MAX_PHOTOS}枚だけを選びました`);
    } catch (err) {
      setError(err instanceof PhotoFileError ? err.message : describePhotoError(err));
    } finally {
      setUploading(false);
    }
  }

  async function run(dryRun: boolean) {
    const problem = validatePhotoPost(input);
    if (problem) return setError(problem);
    setBusy(true);
    setError(null);
    setOutcome(null);
    try {
      const result = await submitPhotoPost(input, dryRun);
      if (dryRun) {
        if (result.status === "posted") setConfirming(true);
        else setError(result.results.filter((r) => !r.ok).map((r) => `${TARGET_LABELS[r.target]}: ${failureReason(r)}`).join(" / "));
        return;
      }
      setConfirming(false);
      setOutcome(result);
      if (result.status === "posted") {
        setPhotos([]);
        setCaption("");
      } else {
        // 成功した投稿先を外し、やり直しで二重に投稿しないようにする。
        setTargets(remainingTargets(targets, result.results));
      }
    } catch (err) {
      setConfirming(false);
      setError(!dryRun && !(err instanceof ApiError) ? LOST_CONNECTION : describePhotoError(err));
    } finally {
      setBusy(false);
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    void run(!confirming);
  }

  return (
    <Card>
      <form onSubmit={submit} noValidate className="flex flex-col gap-5">
        <PhotoPicker
          photos={photos}
          warnRatio={targets.includes("instagram")}
          uploading={uploading}
          disabled={busy}
          onAdd={(files) => void addPhotos(files)}
          onRemove={(id) => {
            edited();
            setPhotos(photos.filter((p) => p.id !== id));
          }}
        />
        <div className="flex flex-col gap-2">
          <label htmlFor={captionId} className="text-[13px] font-medium text-[#5c5663]">投稿文（ハッシュタグも書けます）</label>
          <textarea
            id={captionId}
            disabled={busy}
            className="min-h-28 rounded-xl border border-[#dedbe3] bg-[#fbfafc] px-3.5 py-3 text-sm text-[#211d27] outline-none transition-all focus:border-brand-400 focus:bg-white focus:ring-4 focus:ring-brand-100/70"
            value={caption}
            onChange={(e) => {
              edited();
              setCaption(e.target.value);
            }}
          />
          <p className="text-xs text-[#9a949f]">{caption.trim().length} / {captionLimit(targets)}文字</p>
        </div>
        <PhotoTargets
          options={options}
          targets={targets}
          location={location}
          disabled={busy}
          onTargets={(next) => {
            edited();
            setTargets(next);
          }}
          onLocation={(next) => {
            edited();
            setLocation(next);
          }}
        />

        {confirming && (
          <section aria-label="投稿内容の確認" className="flex flex-col gap-3 rounded-xl border border-brand-200/80 bg-brand-50/60 px-4 py-4 text-sm text-[#211d27]">
            <p className="font-medium">この内容で投稿します。まだ公開されていません。</p>
            <ul className="flex flex-col gap-1">
              {targets.map((target) => {
                const account = options.find((o) => o.target === target)?.accountName;
                return (
                  <li key={target}>
                    {TARGET_LABELS[target]}{target === "instagram" && account ? `（@${account}）` : ""}: {describePlan(target, input)}
                  </li>
                );
              })}
            </ul>
            <p className="whitespace-pre-wrap break-words rounded-lg bg-white px-3 py-2">{caption.trim() || "（投稿文なし）"}</p>
          </section>
        )}
        {error && <Alert variant="error">{error}</Alert>}
        {outcome && <PhotoResults outcome={outcome} />}
        {busy && confirming && <p role="status" className="text-xs text-[#7c7683]">投稿しています。1分ほどかかることがあります。画面を閉じないでください。</p>}

        <div className="flex flex-wrap gap-3">
          <Button type="submit" isLoading={busy} disabled={uploading}>{confirming ? "投稿する" : "内容を確認"}</Button>
          {confirming && <Button type="button" variant="ghost" disabled={busy} onClick={() => setConfirming(false)}>修正する</Button>}
        </div>
      </form>
    </Card>
  );
}
