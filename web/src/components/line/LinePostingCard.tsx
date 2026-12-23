import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { describeLineError, fetchGoogleLocations, type GoogleLocation, type LineOverview, type LineTarget, saveLineSettings } from "../../api/line";
import { Alert } from "../ui/Alert";
import { Button } from "../ui/Button";
import { Card } from "../ui/Card";

const LABELS: Record<LineTarget, string> = {
  instagram: "Instagram",
  google_business_profile: "Googleビジネスプロフィール",
};
const keyOf = (l: GoogleLocation) => `${l.account_id}/${l.location_id}`;

/** 投稿先・Googleの店舗・投稿前の確認（specs/dashboard-line-settings.md §6）。 */
export function LinePostingCard({ line, onChange }: { line: LineOverview; onChange: (next: LineOverview) => void }) {
  const [targets, setTargets] = useState<LineTarget[]>(line.targets);
  const [location, setLocation] = useState<GoogleLocation | null>(line.googleLocation);
  const [confirm, setConfirm] = useState(line.confirm);
  const [locations, setLocations] = useState<GoogleLocation[] | null>(null);
  const [locationError, setLocationError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  const useGoogle = targets.includes("google_business_profile");

  useEffect(() => {
    if (!useGoogle) return;
    let cancelled = false;
    setLocationError(null);
    fetchGoogleLocations()
      .then((found) => {
        if (cancelled) return;
        setLocations(found);
        // 選択済みの店舗は最新の名前にそろえる。未選択で1件だけなら選んでおく。
        setLocation((current) => (current ? (found.find((l) => keyOf(l) === keyOf(current)) ?? current) : found.length === 1 ? found[0] : null));
      })
      .catch((err: unknown) => {
        if (!cancelled) setLocationError(describeLineError(err));
      });
    return () => {
      cancelled = true;
    };
  }, [useGoogle]);

  function edited() {
    setSaved(false);
    setError(null);
  }

  function toggle(target: LineTarget, checked: boolean) {
    edited();
    setTargets(line.availableTargets.filter((t) => (t === target ? checked : targets.includes(t))));
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (targets.length === 0) return setError("投稿先を1つ以上選んでください");
    if (useGoogle && !location) return setError("Googleビジネスプロフィールの店舗を選んでください");
    setBusy(true);
    setError(null);
    try {
      onChange(await saveLineSettings({ targets, googleLocation: location, confirm }));
      setSaved(true);
    } catch (err) {
      setError(describeLineError(err));
    } finally {
      setBusy(false);
    }
  }

  const options = locations ?? [];
  const missing = location && !options.some((l) => keyOf(l) === keyOf(location)) ? [location] : [];

  return (
    <Card>
      <h2 className="text-base font-semibold text-[#28232e]">2. 投稿先</h2>
      <form onSubmit={submit} className="mt-4 flex flex-col gap-4">
        <fieldset className="flex flex-col gap-3">
          <legend className="mb-2 text-[13px] font-medium text-[#5c5663]">写真を投稿するサービス</legend>
          {line.availableTargets.map((target) => (
            <label key={target} className="flex items-center gap-3 text-sm text-[#211d27]">
              <input type="checkbox" className="h-4 w-4 accent-brand-600" checked={targets.includes(target)} onChange={(e) => toggle(target, e.target.checked)} />
              {LABELS[target]}
            </label>
          ))}
        </fieldset>

        {useGoogle && (
          <label className="flex flex-col gap-2 text-[13px] font-medium text-[#5c5663]">
            Googleの店舗
            <select
              className="rounded-xl border border-[#dedbe3] bg-[#fbfafc] px-3.5 py-3 text-sm font-normal text-[#211d27]"
              value={location ? keyOf(location) : ""}
              onChange={(e) => {
                edited();
                setLocation(options.find((l) => keyOf(l) === e.target.value) ?? null);
              }}
            >
              <option value="" disabled>{locations === null && !locationError ? "読み込んでいます..." : "選んでください"}</option>
              {[...missing, ...options].map((l) => (
                <option key={keyOf(l)} value={keyOf(l)}>{l.name || "設定済みの店舗"}</option>
              ))}
            </select>
          </label>
        )}
        {useGoogle && locationError && <Alert variant="warning">店舗の一覧を取得できませんでした。{locationError}</Alert>}
        {useGoogle && locations?.length === 0 && <Alert variant="warning">連携中のGoogleアカウントに店舗がありません。</Alert>}

        <label className="flex items-start gap-3 text-sm text-[#211d27]">
          <input
            type="checkbox"
            className="mt-0.5 h-4 w-4 accent-brand-600"
            checked={confirm}
            onChange={(e) => {
              edited();
              setConfirm(e.target.checked);
            }}
          />
          <span>
            投稿前にLINEで確認する（おすすめ）
            <span className="mt-1 block text-xs text-[#9a949f]">オフにすると、投稿文を送った時点ですぐに公開されます。</span>
          </span>
        </label>

        {error && <Alert variant="error">{error}</Alert>}
        {saved && <Alert variant="info">保存しました。次に送る写真から反映されます。</Alert>}
        <div><Button type="submit" isLoading={busy}>投稿先を保存</Button></div>
      </form>
    </Card>
  );
}
