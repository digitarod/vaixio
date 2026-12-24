import { useState } from "react";
import { formatDateTimeJa } from "../../lib/format";
import { Button } from "../ui/Button";

/** 発行直後だけ表示する招待リンク。閉じると二度と表示できない。 */
export function InviteLinkBox({ url, expiresAt }: { url: string; expiresAt: string }) {
  const [copied, setCopied] = useState<"yes" | "failed" | null>(null);

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied("yes");
    } catch {
      setCopied("failed");
    }
  }

  return (
    <div className="rounded-xl border border-brand-200 bg-brand-50/60 px-4 py-4 text-sm leading-6 text-[#3f3a46]">
      <p>このリンクをお店の担当者に送ってください。</p>
      <p className="my-2 select-all break-all rounded-lg bg-white px-3 py-2 font-mono text-xs text-[#211d27]" aria-label="招待リンク">{url}</p>
      <p className="text-xs text-[#7c7683]">{formatDateTimeJa(expiresAt)}まで有効・1人だけ使えます。この画面を離れると、もう一度は表示できません。</p>
      <div className="mt-3 flex items-center gap-3">
        <Button variant="secondary" onClick={() => void copy()}>リンクをコピー</Button>
        <span role="status" className="text-xs text-[#5c5663]">
          {copied === "yes" ? "コピーしました" : copied === "failed" ? "コピーできませんでした。リンクを選択してコピーしてください" : ""}
        </span>
      </div>
    </div>
  );
}
