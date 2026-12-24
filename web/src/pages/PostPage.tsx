import { useEffect, useState } from "react";
import { fetchPhotoTargets, type PhotoTargetOption } from "../api/photos";
import { describeToolError, fetchAvailableTools } from "../api/tools";
import { PageHeader } from "../components/layout/PageHeader";
import { PhotoPostForm } from "../components/photo/PhotoPostForm";
import { TikTokPanel } from "../components/post/TikTokPanel";
import { Alert } from "../components/ui/Alert";
import { Spinner } from "../components/ui/Spinner";

type Kind = "photo" | "tiktok";
interface Available {
  photoTargets: PhotoTargetOption[];
  tiktok: boolean;
  canSchedule: boolean;
}

const TAB_LABELS: Record<Kind, string> = { photo: "写真", tiktok: "TikTok動画" };
const DESCRIPTIONS: Record<Kind, string> = {
  photo: "写真を選んで、InstagramやGoogleビジネスプロフィールへ投稿します。",
  tiktok: "TikTokへ動画を投稿します。日時を指定すると、その時刻にサーバーが自動で実行します。",
};

/** 投稿画面。契約に写真とTikTokの両方がある時だけ切り替えを出す（specs/dashboard-photo-post.md §1）。 */
export function PostPage() {
  const [available, setAvailable] = useState<Available | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Kind>("photo");

  useEffect(() => {
    let cancelled = false;
    Promise.all([fetchAvailableTools(), fetchPhotoTargets()])
      .then(([{ tools }, photoTargets]) => {
        if (cancelled) return;
        setAvailable({
          photoTargets,
          tiktok: tools.includes("tiktok.post.create") && tools.includes("tiktok.creator.info"),
          canSchedule: tools.includes("vaixio.post.schedule") && tools.includes("vaixio.post.schedule.list"),
        });
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(describeToolError(err));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const kinds: Kind[] = available ? [...(available.photoTargets.length > 0 ? ["photo" as const] : []), ...(available.tiktok ? ["tiktok" as const] : [])] : [];
  const kind = kinds.includes(selected) ? selected : kinds[0];

  return (
    <section className="console-enter">
      <PageHeader eyebrow="PUBLISH / 02" title="投稿" description={kind ? DESCRIPTIONS[kind] : "連携したサービスへ投稿します。"} />
      {error && <Alert variant="error">{error}</Alert>}
      {!error && !available && <Spinner label="使える投稿先を確認しています..." />}
      {available && !kind && <Alert variant="warning">この契約では投稿機能が有効になっていません。担当者にお問い合わせください。</Alert>}
      {kinds.length > 1 && (
        <div role="group" aria-label="投稿の種類" className="mb-6 inline-flex gap-1 rounded-xl border border-[#e6e3ea] bg-white p-1">
          {kinds.map((k) => (
            <button
              key={k}
              type="button"
              aria-pressed={k === kind}
              className={`rounded-lg px-4 py-2 text-sm font-medium ${k === kind ? "bg-brand-600 text-white" : "text-[#6f6977] hover:bg-[#efedf3]"}`}
              onClick={() => setSelected(k)}
            >
              {TAB_LABELS[k]}
            </button>
          ))}
        </div>
      )}
      {/* 切り替えても入力中の内容が消えないよう、隠すだけにする */}
      {available && kinds.includes("photo") && <div hidden={kind !== "photo"}><PhotoPostForm options={available.photoTargets} /></div>}
      {available && kind === "tiktok" && <TikTokPanel canSchedule={available.canSchedule} />}
    </section>
  );
}
