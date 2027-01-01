import { useState } from "react";

/** 項目名・値・コピーボタンの1行。<dl> の中で使う。値が無い時は「確認できません」と出す。 */
export function CopyRow({ label, value, copyable = true }: { label: string; value: string | null; copyable?: boolean }) {
  const [result, setResult] = useState<"yes" | "failed" | null>(null);

  async function copy() {
    if (value === null) return;
    try {
      await navigator.clipboard.writeText(value);
      setResult("yes");
    } catch {
      setResult("failed");
    }
    setTimeout(() => setResult(null), 2000);
  }

  return (
    <div className="flex flex-col gap-1">
      <dt className="text-[13px] font-medium text-[#5c5663]">{label}</dt>
      <dd className="flex items-start gap-3">
        <span className="min-w-0 flex-1 whitespace-pre-wrap break-all font-mono text-xs leading-6 text-[#211d27]">{value ?? "確認できません"}</span>
        {copyable && value !== null && (
          <button
            type="button"
            aria-label={`${label}をコピー`}
            onClick={() => void copy()}
            className="shrink-0 rounded-lg px-2 py-1 text-xs font-medium text-brand-700 hover:bg-brand-50"
          >
            <span role="status">{result === "yes" ? "コピーしました" : result === "failed" ? "コピーできません" : "コピー"}</span>
          </button>
        )}
      </dd>
    </div>
  );
}
