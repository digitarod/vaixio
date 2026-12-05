import { useId } from "react";
import type { CreatorInfo } from "../../api/tools";
import { Field } from "../ui/Field";
import { DirectPostOptions } from "./DirectPostOptions";
import { VideoPreview } from "./VideoPreview";
import { BRANDED_NOT_PRIVATE_HINT, MODE_LABELS, type PostMode, PRIVACY_LABELS, type TikTokPostInput } from "./tiktok-post";

const CONTROL =
  "rounded-xl border border-[#dedbe3] bg-[#fbfafc] px-3.5 py-3 text-sm text-[#211d27] outline-none transition-all focus:border-brand-400 focus:bg-white focus:ring-4 focus:ring-brand-100/70";
const LABEL = "text-[13px] font-medium text-[#5c5663]";

interface PostFieldsProps {
  input: TikTokPostInput;
  creator: CreatorInfo;
  /** 予約投稿ツールが許可されているときだけ予約日時欄を出す */
  allowSchedule: boolean;
  onChange: (next: TikTokPostInput) => void;
}

/** 投稿画面の入力欄。状態は持たず、親(TikTokPostForm)に変更を返すだけ。 */
export function PostFields({ input, creator, allowSchedule, onChange }: PostFieldsProps) {
  const ids = { mode: useId(), title: useId(), privacy: useId() };
  const set = (patch: Partial<TikTokPostInput>) => onChange({ ...input, ...patch });

  return (
    <div className="flex flex-col gap-5">
      <Field
        label="動画URL"
        type="url"
        name="videoUrl"
        required
        placeholder="https://digitarod.com/wp-content/uploads/....mp4"
        helperText="TikTokが取りに行ける公開URL（登録済みのドメイン配下）を指定します"
        value={input.videoUrl}
        onChange={(e) => set({ videoUrl: e.target.value, videoDurationSec: undefined })}
      />
      {/^https:\/\/\S+\.\S+$/.test(input.videoUrl.trim()) && (
        <VideoPreview
          url={input.videoUrl.trim()}
          maxDurationSec={creator.maxVideoPostDurationSec}
          onDuration={(sec) => set({ videoDurationSec: sec })}
        />
      )}

      <div className="flex flex-col gap-2">
        <label htmlFor={ids.mode} className={LABEL}>投稿方法</label>
        <select id={ids.mode} className={CONTROL} value={input.mode} onChange={(e) => set({ mode: e.target.value as PostMode })}>
          {(Object.keys(MODE_LABELS) as PostMode[]).map((mode) => (
            <option key={mode} value={mode}>{MODE_LABELS[mode]}</option>
          ))}
        </select>
        <p className="text-xs text-[#9a949f]">
          {input.mode === "inbox"
            ? "TikTokアプリの受信箱に下書きが届き、最後の投稿はアプリで行います（キャプションはアプリで入力）"
            : "TikTokの審査前は、投稿先が非公開アカウントの場合のみ投稿できます"}
        </p>
      </div>

      {input.mode === "direct" && (
        <div className="flex flex-col gap-2">
          <label htmlFor={ids.privacy} className={LABEL}>公開範囲</label>
          <select id={ids.privacy} className={CONTROL} value={input.privacyLevel} onChange={(e) => set({ privacyLevel: e.target.value })}>
            <option value="">選択してください</option>
            {creator.privacyLevelOptions.map((level) => (
              <option
                key={level}
                value={level}
                disabled={level === "SELF_ONLY" && input.brandedContent}
                title={level === "SELF_ONLY" && input.brandedContent ? BRANDED_NOT_PRIVATE_HINT : undefined}
              >
                {PRIVACY_LABELS[level] ?? level}
                {level === "SELF_ONLY" && input.brandedContent ? "（ブランドコンテンツでは選べません）" : ""}
              </option>
            ))}
          </select>
          {input.brandedContent && <p className="text-xs text-[#9a949f]">{BRANDED_NOT_PRIVATE_HINT}</p>}
        </div>
      )}

      {input.mode === "direct" && <DirectPostOptions input={input} creator={creator} set={set} />}

      <div className="flex flex-col gap-2">
        <label htmlFor={ids.title} className={LABEL}>キャプション（任意）</label>
        <textarea
          id={ids.title}
          className={`${CONTROL} min-h-24`}
          maxLength={2200}
          value={input.title}
          onChange={(e) => set({ title: e.target.value })}
        />
      </div>

      {allowSchedule && (
      <Field
        label="予約日時（任意）"
        type="datetime-local"
        name="scheduledAt"
        helperText="空欄なら今すぐ実行します。指定するとその時刻にサーバーが自動で実行します"
        value={input.scheduledAt}
        onChange={(e) => set({ scheduledAt: e.target.value })}
      />
      )}
    </div>
  );
}
