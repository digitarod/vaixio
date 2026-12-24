import { describe, expect, it } from "vitest";
import { fitsInstagram } from "../../lib/photo-file";
import { captionLimit, remainingTargets, validatePhotoPost } from "./photo-post";

describe("photo-post", () => {
  it("投稿文が無い時も、Googleに追加済みなら二重に送らない", () => {
    const results = [{ target: "instagram" as const, ok: false }, { target: "google_business_profile_photos" as const, ok: true }];
    expect(remainingTargets(["instagram", "google_business_profile"], results)).toEqual(["instagram"]);
  });

  it("文字数の上限は選んだ投稿先に合わせる", () => {
    expect(captionLimit(["instagram"])).toBe(2200);
    expect(captionLimit(["instagram", "google_business_profile"])).toBe(1500);
    expect(validatePhotoPost({ photoIds: ["a"], caption: "あ".repeat(2201), targets: ["instagram"], location: null })).toContain("2200文字まで");
  });

  it("Instagramの縦横比を判定する", () => {
    expect(fitsInstagram({ width: 1080, height: 1350 })).toBe(true);
    expect(fitsInstagram({ width: 1620, height: 2160 })).toBe(false);
    expect(fitsInstagram({ width: 1910, height: 1000 })).toBe(true);
  });
});
