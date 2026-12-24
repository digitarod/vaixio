import { ApiError, request } from "./client";
import { translateApiError } from "../lib/errorMessages";

/** 写真投稿のAPI（specs/dashboard-photo-post.md §4）。 */
export type PhotoTarget = "instagram" | "google_business_profile";

export interface PhotoTargetOption {
  target: PhotoTarget;
  connected: boolean;
  accountName: string | null;
}

export interface ShopLocation {
  accountId: string;
  locationId: string;
  name: string;
}

export interface UploadedPhoto {
  id: string;
  width: number;
  height: number;
}

export interface PhotoPostResult {
  /** 投稿先。2枚目以降をGoogleの「写真」に追加した分は google_business_profile_photos */
  target: PhotoTarget | "google_business_profile_photos";
  ok: boolean;
  error_code?: string;
  message?: string;
}

export interface PhotoPostOutcome {
  status: "posted" | "partially_failed" | "failed";
  results: PhotoPostResult[];
}

export interface PhotoPostInput {
  photoIds: string[];
  caption: string;
  targets: PhotoTarget[];
  location: ShopLocation | null;
}

export async function fetchPhotoTargets(): Promise<PhotoTargetOption[]> {
  return (await request<{ targets: PhotoTargetOption[] }>("/photo-post/options")).targets;
}

export async function fetchShopLocations(): Promise<ShopLocation[]> {
  return (await request<{ locations: ShopLocation[] }>("/photo-post/locations")).locations;
}

export function uploadPhoto(jpeg: Blob): Promise<UploadedPhoto> {
  return request("/photos", { method: "POST", headers: { "Content-Type": "image/jpeg" }, body: jpeg });
}

export function submitPhotoPost(input: PhotoPostInput, dryRun: boolean): Promise<PhotoPostOutcome> {
  const location =
    input.targets.includes("google_business_profile") && input.location
      ? { google_location: { account_id: input.location.accountId, location_id: input.location.locationId } }
      : {};
  return request("/photo-post", {
    method: "POST",
    body: JSON.stringify({ photo_ids: input.photoIds, caption: input.caption, targets: input.targets, ...location, dry_run: dryRun }),
  });
}

export function describePhotoError(err: unknown): string {
  if (!(err instanceof ApiError)) return "通信エラーが発生しました。もう一度お試しください";
  return err.detail?.message ?? translateApiError(err.code);
}
