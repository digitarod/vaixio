import { formatDateTimeJa } from "../../lib/format";
import { Card } from "../ui/Card";
import { MODE_LABELS, PRIVACY_LABELS, type TikTokPostInput, uploadedVideoName } from "./tiktok-post";

interface PostPreviewProps {
  input: TikTokPostInput;
  accountName: string;
  /** dry_run の返り値（tiktok.post.create の notes を表示に使う） */
  preview: Record<string, unknown>;
}

/** dry_run（TikTokには何も送らない）で確認した内容を、実行前に人が読める形で見せる。 */
export function PostPreview({ input, accountName, preview }: PostPreviewProps) {
  const notes = Array.isArray(preview.notes) ? preview.notes.filter((n): n is string => typeof n === "string") : [];
  const uploaded = uploadedVideoName(input.videoUrl.trim());
  const rows: [string, string][] = [
    ["投稿先", `TikTok「${accountName}」`],
    ["投稿方法", MODE_LABELS[input.mode]],
    uploaded ? ["動画", uploaded] : ["動画URL", input.videoUrl.trim()],
    ...(input.title.trim() ? [["キャプション", input.title.trim()] as [string, string]] : []),
    ...(input.mode === "direct" ? [["公開範囲", PRIVACY_LABELS[input.privacyLevel] ?? input.privacyLevel] as [string, string]] : []),
    ...(input.mode === "direct"
      ? ([
          ["許可する操作", [input.allowComment && "コメント", input.allowDuet && "デュエット", input.allowStitch && "スティッチ"].filter(Boolean).join("・") || "なし"],
          ["開示", input.commercial ? [input.yourBrand && "あなたのブランド", input.brandedContent && "ブランドコンテンツ"].filter(Boolean).join("・") : "なし"],
        ] as [string, string][])
      : []),
    ["実行", input.scheduledAt ? `${formatDateTimeJa(new Date(input.scheduledAt).toISOString())} に予約` : "今すぐ"],
  ];

  return (
    <Card className="border-brand-200 bg-brand-50/40">
      <p className="mb-4 font-mono text-[9px] tracking-[0.16em] text-[#857aab]">PREVIEW / まだ送信していません</p>
      <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-[120px_minmax(0,1fr)]" aria-label="投稿内容の確認">
        {rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-[#7c7683]">{label}</dt>
            <dd className="break-all text-[#211d27]">{value}</dd>
          </div>
        ))}
      </dl>
      {notes.length > 0 && (
        <ul className="mt-4 list-disc space-y-1 pl-5 text-xs leading-5 text-amber-800">
          {notes.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      )}
    </Card>
  );
}
