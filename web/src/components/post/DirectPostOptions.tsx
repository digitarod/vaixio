import type { CreatorInfo } from "../../api/tools";
import { COMMERCIAL_INCOMPLETE_HINT, type TikTokPostInput } from "./tiktok-post";

interface DirectPostOptionsProps {
  input: TikTokPostInput;
  creator: CreatorInfo;
  set: (patch: Partial<TikTokPostInput>) => void;
}

function Check({ label, checked, disabled, note, onChange }: { label: string; checked: boolean; disabled?: boolean; note?: string; onChange: (v: boolean) => void }) {
  return (
    <label className={`flex items-start gap-2.5 text-sm ${disabled ? "text-[#aaa4ae]" : "text-[#3d3844]"}`}>
      <input type="checkbox" className="mt-0.5 h-4 w-4 accent-brand-600" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span>
        {label}
        {note && <span className="block text-xs text-[#9a949f]">{note}</span>}
      </span>
    </label>
  );
}

/**
 * 直接投稿のときだけ出す設定（TikTokのContent Sharing Guidelinesの要件）。
 * - コメント/デュエット/スティッチは既定でOFF。アカウント側で無効なら選べない。
 * - 商業目的コンテンツの申告（あなたのブランド=プロモーション、ブランドコンテンツ=有料パートナーシップ）。
 */
export function DirectPostOptions({ input, creator, set }: DirectPostOptionsProps) {
  const off = "このアカウントの設定で無効になっています";
  const label = input.brandedContent ? "「有料パートナーシップ」" : input.yourBrand ? "「プロモーションコンテンツ」" : null;

  return (
    <div className="flex flex-col gap-5">
      <fieldset className="flex flex-col gap-2.5">
        <legend className="mb-2 text-[13px] font-medium text-[#5c5663]">視聴者に許可する操作</legend>
        <Check label="コメントを許可" checked={input.allowComment} disabled={creator.commentDisabled} note={creator.commentDisabled ? off : undefined} onChange={(v) => set({ allowComment: v })} />
        <Check label="デュエットを許可" checked={input.allowDuet} disabled={creator.duetDisabled} note={creator.duetDisabled ? off : undefined} onChange={(v) => set({ allowDuet: v })} />
        <Check label="スティッチを許可" checked={input.allowStitch} disabled={creator.stitchDisabled} note={creator.stitchDisabled ? off : undefined} onChange={(v) => set({ allowStitch: v })} />
      </fieldset>

      <fieldset className="flex flex-col gap-2.5 rounded-xl border border-[#e6e3eb] p-4">
        <legend className="px-1 text-[13px] font-medium text-[#5c5663]">コンテンツの開示</legend>
        <Check
          label="商業目的のコンテンツです"
          note="自分や第三者の商品・サービス・ブランドを宣伝する場合はONにしてください"
          checked={input.commercial}
          onChange={(v) => set({ commercial: v, ...(v ? {} : { yourBrand: false, brandedContent: false }) })}
        />
        {input.commercial && (
          <div className="ml-6 flex flex-col gap-2.5">
            <Check label="あなたのブランド" note="自分や自社の商品・事業の宣伝" checked={input.yourBrand} onChange={(v) => set({ yourBrand: v })} />
            <Check
              label="ブランドコンテンツ"
              note="他のブランドとのタイアップ（有料パートナーシップ）。公開範囲「自分のみ」では選べません"
              checked={input.brandedContent}
              disabled={input.privacyLevel === "SELF_ONLY"}
              onChange={(v) => set({ brandedContent: v })}
            />
            {label ? (
              <p className="text-xs text-brand-800">この動画には{label}のラベルが表示されます。</p>
            ) : (
              <p className="text-xs text-amber-700">{COMMERCIAL_INCOMPLETE_HINT}</p>
            )}
          </div>
        )}
      </fieldset>
    </div>
  );
}
