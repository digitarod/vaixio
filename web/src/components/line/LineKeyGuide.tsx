const LINK = "text-brand-700 underline";
const BOX = "rounded-xl bg-[#f8f7fa] px-4 py-4 text-sm leading-7 text-[#5c5663]";

export const ManagerLink = () => (
  <a className={LINK} href="https://manager.line.biz/" target="_blank" rel="noreferrer">LINE Official Account Manager</a>
);

/** 管理画面で押す順番。 */
export function Path({ items }: { items: string[] }) {
  return (
    <span className="my-1 flex flex-wrap items-center gap-2">
      {items.map((item, i) => (
        <span key={item} className="flex items-center gap-2">
          {i > 0 && <span aria-hidden="true">→</span>}
          <span className="rounded-lg border border-[#d9d4de] bg-white px-2 leading-7 text-[#28232e]">{item}</span>
        </span>
      ))}
    </span>
  );
}

/** 手順1: Messaging APIの利用開始（specs/line-easy-connect.md §1）。 */
export function LineStartGuide() {
  return (
    <div className={BOX}>
      <ol className="list-decimal pl-5">
        <li><ManagerLink />を、パソコンのブラウザで開き、お店のアカウントを選びます。「管理者」の権限が必要です。</li>
        <li>次の順に押します。<Path items={["設定", "Messaging API", "Messaging APIを利用する"]} /></li>
        <li>「プロバイダー」は、お店の名前で新しく作ります。<strong className="font-medium text-[#3f3a46]">後から変えられません。</strong></li>
        <li>「同意する」、「OK」の順に押すと、使えるようになります。</li>
      </ol>
    </div>
  );
}

/** 手順2: チャネルIDとチャネルシークレットのある場所。 */
export function LineKeyGuide() {
  return (
    <div className={BOX}>
      <p><ManagerLink />で、次の順に押します。</p>
      <Path items={["設定", "Messaging API"]} />
      <p>「Channel ID」と「Channel secret」の右にある「コピー」を押して、下に1つずつ貼り付けます。</p>
    </div>
  );
}
