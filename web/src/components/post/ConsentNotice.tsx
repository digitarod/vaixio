const MUSIC_URL = "https://www.tiktok.com/legal/page/global/music-usage-confirmation/en";
const BRANDED_URL = "https://www.tiktok.com/legal/page/global/bc-policy/en";

const LINK = "text-brand-700 underline";

/** 投稿ボタンの直前に出す同意文言（TikTokのガイドラインの要件）。 */
export function ConsentNotice({ kind }: { kind: "music" | "branded" }) {
  return (
    <p className="text-xs leading-5 text-[#7c7683]">
      投稿すると、TikTokの
      {kind === "branded" && (
        <>
          <a href={BRANDED_URL} target="_blank" rel="noreferrer" className={LINK}>ブランドコンテンツポリシー</a>
          および
        </>
      )}
      <a href={MUSIC_URL} target="_blank" rel="noreferrer" className={LINK}>音楽利用確認</a>
      に同意したものとみなされます。
    </p>
  );
}
