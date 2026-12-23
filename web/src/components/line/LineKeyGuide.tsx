const LINK = "text-brand-700 underline";

/** 2つのキーの取得場所の案内。 */
export function LineKeyGuide() {
  return (
    <div className="rounded-xl bg-[#f8f7fa] px-4 py-4 text-sm leading-7 text-[#5c5663]">
      <p className="font-medium text-[#3f3a46]">キーの取得方法</p>
      <ol className="mt-1 list-decimal pl-5">
        <li>
          <a className={LINK} href="https://manager.line.biz/" target="_blank" rel="noreferrer">LINE Official Account Manager</a>
          の「設定」→「Messaging API」で、Messaging APIの利用を開始します。
        </li>
        <li>
          <a className={LINK} href="https://developers.line.biz/console/" target="_blank" rel="noreferrer">LINE Developers</a>
          でそのチャネルを開き、「チャネル基本設定」の「チャネルシークレット」をコピーします。
        </li>
        <li>「Messaging API設定」の一番下で「チャネルアクセストークン（長期）」を発行してコピーします。</li>
        <li>同じページの「Webhookの利用」をオンにします（Webhook URLの入力は不要です。保存すると自動で設定されます）。</li>
      </ol>
    </div>
  );
}
