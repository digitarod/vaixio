import { type FormEvent, useState } from "react";
import { type CustomerFeature, type CustomerInput, describeAdminError } from "../../api/admin";
import { Alert } from "../ui/Alert";
import { Button } from "../ui/Button";
import { Field } from "../ui/Field";
import { FEATURES } from "./features";

interface CustomerFormProps {
  initial?: CustomerInput;
  submitLabel: string;
  onSubmit: (input: CustomerInput) => Promise<void>;
  onCancel: () => void;
}

/** お店の追加・変更の共通フォーム。 */
export function CustomerForm({ initial, submitLabel, onSubmit, onCancel }: CustomerFormProps) {
  const [name, setName] = useState(initial?.name ?? "");
  const [features, setFeatures] = useState<CustomerFeature[]>(initial?.features ?? []);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function toggle(id: CustomerFeature) {
    setFeatures((current) => (current.includes(id) ? current.filter((f) => f !== id) : [...current, id]));
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return setError("店名を入力してください");
    if (features.length === 0) return setError("使う機能を1つ以上選んでください");
    if (features.includes("line") && !features.some((f) => ["instagram", "google_business_profile", "reservation", "ai_answer"].includes(f))) {
      return setError("LINEには、InstagramかGoogleビジネスプロフィールかLINE予約かAIの自動応答も選んでください");
    }
    if (features.includes("reservation") && !features.includes("line")) return setError("LINE予約には、LINEも選んでください");
    if (features.includes("ai_answer") && !features.includes("line")) return setError("AIの自動応答には、LINEも選んでください");
    if (features.includes("notion") && !features.includes("reservation") && !features.includes("ai_answer")) return setError("Notionには、LINE予約かAIの自動応答も選んでください");
    setBusy(true);
    setError(null);
    try {
      await onSubmit({ name: name.trim(), features });
    } catch (err) {
      setError(describeAdminError(err));
      setBusy(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-5">
      <Field label="店名" value={name} maxLength={100} onChange={(e) => setName(e.target.value)} helperText="お店の人の画面にも表示されます。あとから変更できます" />
      <fieldset>
        <legend className="text-[13px] font-medium text-[#5c5663]">使う機能</legend>
        <div className="mt-2 grid gap-2.5 sm:grid-cols-2">
          {FEATURES.map((feature) => (
            <label key={feature.id} className="flex cursor-pointer items-start gap-3 rounded-xl border border-[#e6e3ea] bg-[#fbfafc] px-3.5 py-3">
              <input type="checkbox" className="mt-0.5 h-4 w-4 accent-brand-600" checked={features.includes(feature.id)} onChange={() => toggle(feature.id)} />
              <span>
                <span className="block text-sm text-[#211d27]">{feature.label}</span>
                <span className="mt-0.5 block text-xs leading-5 text-[#8a8490]">{feature.description}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      {error && <Alert variant="error">{error}</Alert>}
      <div className="flex flex-wrap gap-3">
        <Button type="submit" isLoading={busy}>{submitLabel}</Button>
        <Button variant="secondary" disabled={busy} onClick={onCancel} type="button">やめる</Button>
      </div>
    </form>
  );
}
