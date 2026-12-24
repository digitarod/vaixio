import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { describePhotoError, fetchShopLocations, type PhotoTarget, type PhotoTargetOption, type ShopLocation } from "../../api/photos";
import { Alert } from "../ui/Alert";
import { TARGET_LABELS } from "./photo-post";

interface PhotoTargetsProps {
  options: PhotoTargetOption[];
  targets: PhotoTarget[];
  location: ShopLocation | null;
  disabled: boolean;
  onTargets: (next: PhotoTarget[]) => void;
  onLocation: (next: ShopLocation | null) => void;
}
const keyOf = (l: ShopLocation) => `${l.accountId}/${l.locationId}`;

/** 投稿先と、Googleの店舗の選択。 */
export function PhotoTargets({ options, targets, location, disabled, onTargets, onLocation }: PhotoTargetsProps) {
  const [locations, setLocations] = useState<ShopLocation[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const useGoogle = targets.includes("google_business_profile");

  useEffect(() => {
    if (!useGoogle || locations) return;
    let cancelled = false;
    setError(null);
    fetchShopLocations()
      .then((found) => {
        if (cancelled) return;
        setLocations(found);
        if (found.length === 1) onLocation(found[0]);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(describePhotoError(err));
      });
    return () => {
      cancelled = true;
    };
    // onLocation は親の描画ごとに変わるので依存に入れない（入れると取得をやり直してしまう）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [useGoogle, locations]);

  return (
    <div className="flex flex-col gap-4">
      <fieldset disabled={disabled} className="flex flex-col gap-3">
        <legend className="mb-2 text-[13px] font-medium text-[#5c5663]">投稿先</legend>
        {options.map(({ target, connected, accountName }) => (
          <div key={target} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-[#211d27]">
            <label className="flex items-center gap-3">
              <input
                type="checkbox"
                className="h-4 w-4 accent-brand-600"
                disabled={!connected}
                checked={targets.includes(target)}
                onChange={(e) => onTargets(options.map((o) => o.target).filter((t) => (t === target ? e.target.checked : targets.includes(t))))}
              />
              {TARGET_LABELS[target]}
            </label>
            {connected && accountName && <span className="text-[#7c7683]">{target === "instagram" ? `@${accountName}` : accountName}</span>}
            {!connected && (
              <span className="text-xs text-[#7c7683]">
                未連携です。<Link to="/connections" className="text-brand-700 underline">連携サービス</Link>から連携してください
              </span>
            )}
          </div>
        ))}
      </fieldset>

      {useGoogle && (
        <label className="flex flex-col gap-2 text-[13px] font-medium text-[#5c5663]">
          Googleの店舗
          <select
            className="rounded-xl border border-[#dedbe3] bg-[#fbfafc] px-3.5 py-3 text-sm font-normal text-[#211d27]"
            disabled={disabled}
            value={location ? keyOf(location) : ""}
            onChange={(e) => onLocation(locations?.find((l) => keyOf(l) === e.target.value) ?? null)}
          >
            <option value="" disabled>{locations === null && !error ? "読み込んでいます..." : "選んでください"}</option>
            {locations?.map((l) => <option key={keyOf(l)} value={keyOf(l)}>{l.name || "名前の無い店舗"}</option>)}
          </select>
        </label>
      )}
      {useGoogle && error && <Alert variant="warning">店舗の一覧を取得できませんでした。{error}</Alert>}
      {useGoogle && locations?.length === 0 && <Alert variant="warning">連携中のGoogleアカウントに店舗がありません。</Alert>}
    </div>
  );
}
