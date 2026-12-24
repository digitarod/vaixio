import type { PhotoPostInput, PhotoPostResult, PhotoTarget } from "../../api/photos";
import { translateApiError } from "../../lib/errorMessages";

export const MAX_PHOTOS = 10;
export const TARGET_LABELS: Record<PhotoPostResult["target"], string> = {
  instagram: "Instagram",
  google_business_profile: "Googleビジネスプロフィール",
  google_business_profile_photos: "Googleのお店の「写真」",
};
const CAPTION_MAX: Record<PhotoTarget, number> = { instagram: 2200, google_business_profile: 1500 };

export interface SelectedPhoto {
  id: string;
  previewUrl: string;
  width: number;
  height: number;
}

/** 選んだ投稿先すべてに収まる文字数。 */
export function captionLimit(targets: PhotoTarget[]): number {
  return Math.min(CAPTION_MAX.instagram, ...targets.map((t) => CAPTION_MAX[t]));
}

export function validatePhotoPost(input: PhotoPostInput): string | null {
  if (input.photoIds.length === 0) return "写真を選んでください";
  if (input.targets.length === 0) return "投稿先を1つ以上選んでください";
  if (input.targets.includes("google_business_profile") && !input.location) return "Googleの店舗を選んでください";
  const max = captionLimit(input.targets);
  if (input.caption.trim().length > max) return `投稿文は${max}文字までにしてください（今は${input.caption.trim().length}文字）`;
  return null;
}

/** まだ成功していない投稿先。投稿文が無い時、Googleの成否は「写真」への追加の結果で決まる。 */
export function remainingTargets(targets: PhotoTarget[], results: PhotoPostResult[]): PhotoTarget[] {
  return targets.filter((t) => !results.some((r) => r.ok && r.target.startsWith(t)));
}

export function failureReason(result: PhotoPostResult): string {
  return result.error_code && result.error_code !== "UNKNOWN" ? translateApiError(result.error_code) : "投稿先でエラーが起きました";
}

/** 確認画面で、投稿先ごとに何が起きるかを伝える文。 */
export function describePlan(target: PhotoTarget, input: PhotoPostInput): string {
  const count = input.photoIds.length;
  if (target === "instagram") return count === 1 ? "写真1枚の投稿" : `写真${count}枚をまとめた投稿（カルーセル）`;
  const shop = input.location?.name ? `「${input.location.name}」` : "お店";
  if (input.caption.trim() === "") return `${shop}の「写真」に${count}枚を追加（投稿文が無いので、投稿は作りません）`;
  return count === 1 ? `${shop}の投稿（写真1枚）` : `${shop}の投稿（1枚目）と、お店の「写真」への追加（残り${count - 1}枚）`;
}
