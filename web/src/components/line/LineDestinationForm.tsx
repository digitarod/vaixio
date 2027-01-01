import { useState } from "react";
import type { FormEvent } from "react";
import type { LineDestination, LineDestinationInput, LineEventKind } from "../../api/line";
import { Alert } from "../ui/Alert";
import { Button } from "../ui/Button";
import { Field } from "../ui/Field";

const KINDS: Array<{ kind: LineEventKind; label: string }> = [
  { kind: "message", label: "メッセージ" },
  { kind: "postback", label: "ボタンの操作" },
  { kind: "friend", label: "友だち追加・ブロック" },
  { kind: "other", label: "その他（グループへの参加など）" },
];
const CHECKBOX = "mt-0.5 h-4 w-4 accent-brand-600";

interface Props {
  initial?: LineDestination;
  busy: boolean;
  error: string | null;
  onSubmit: (input: LineDestinationInput) => void;
  onCancel: () => void;
}

/** 転送先の追加・変更（specs/line-webhook-forwarding.md §1）。 */
export function LineDestinationForm({ initial, busy, error, onSubmit, onCancel }: Props) {
  const [name, setName] = useState(initial?.name ?? "");
  const [url, setUrl] = useState(initial?.url ?? "");
  const [kinds, setKinds] = useState<LineEventKind[]>(initial?.kinds ?? KINDS.map((k) => k.kind));
  const [includeStaff, setIncludeStaff] = useState(initial?.includeStaff ?? false);
  const [enabled, setEnabled] = useState(initial?.enabled ?? true);
  const [kindError, setKindError] = useState(false);

  function submit(e: FormEvent) {
    e.preventDefault();
    setKindError(kinds.length === 0);
    if (kinds.length > 0) onSubmit({ name, url, kinds, includeStaff, enabled });
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <Field label="名前" required maxLength={50} placeholder="予約システム" value={name} onChange={(e) => setName(e.target.value)} />
      <Field
        label="Webhook URL"
        type="url"
        required
        maxLength={1000}
        placeholder="https://"
        autoComplete="off"
        value={url}
        onChange={(e) => setUrl(e.target.value)}
        helperText="転送先のサービスで「LINEに登録するURL」として案内されているものです。"
      />
      <fieldset className="flex flex-col gap-3">
        <legend className="mb-2 text-[13px] font-medium text-[#5c5663]">転送する通知</legend>
        {KINDS.map(({ kind, label }) => (
          <label key={kind} className="flex items-start gap-3 text-sm text-[#211d27]">
            <input
              type="checkbox"
              className={CHECKBOX}
              checked={kinds.includes(kind)}
              onChange={(e) => setKinds(KINDS.map((k) => k.kind).filter((k) => (k === kind ? e.target.checked : kinds.includes(k))))}
            />
            {label}
          </label>
        ))}
      </fieldset>
      <label className="flex items-start gap-3 text-sm text-[#211d27]">
        <input type="checkbox" className={CHECKBOX} checked={includeStaff} onChange={(e) => setIncludeStaff(e.target.checked)} />
        <span>
          写真を送るスタッフの通知も転送する
          <span className="mt-1 block text-xs text-[#7c7683]">転送先も自動で返信する場合は、オフのままにしてください。VAIXIOの返信とぶつかり、どちらかが届かなくなります。</span>
        </span>
      </label>
      {initial && (
        <label className="flex items-start gap-3 text-sm text-[#211d27]">
          <input type="checkbox" className={CHECKBOX} checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
          この転送先を使う
        </label>
      )}
      {kindError && <Alert variant="error">転送する通知を1つ以上選んでください</Alert>}
      {error && <Alert variant="error">{error}</Alert>}
      <div className="flex flex-wrap gap-3">
        <Button type="submit" isLoading={busy}>{initial ? "変更を保存" : "追加する"}</Button>
        <Button type="button" variant="secondary" disabled={busy} onClick={onCancel}>キャンセル</Button>
      </div>
    </form>
  );
}
