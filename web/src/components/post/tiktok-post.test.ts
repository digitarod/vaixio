import { describe, expect, it } from "vitest";
import {
  buildTikTokRequest,
  COMMERCIAL_INCOMPLETE_HINT,
  EMPTY_INPUT,
  isCommercialIncomplete,
  isTooLong,
  validateInput,
} from "./tiktok-post";

const URL_ = "https://digitarod.com/wp-content/uploads/a.mp4";

describe("tiktok-post", () => {
  it("builds an inbox post without privacy level", () => {
    expect(buildTikTokRequest({ ...EMPTY_INPUT, videoUrl: ` ${URL_} ` }, true)).toEqual({
      tool: "tiktok.post.create",
      args: { mode: "inbox", media_type: "video", video_url: URL_, dry_run: true },
    });
  });

  it("builds a direct post with caption and privacy level", () => {
    const req = buildTikTokRequest({ ...EMPTY_INPUT, videoUrl: URL_, mode: "direct", title: "#kame", privacyLevel: "SELF_ONLY" }, false);
    // ガイドラインどおり、操作の許可と商業目的の開示は既定でOFF
    expect(req.args).toEqual({
      mode: "direct",
      media_type: "video",
      video_url: URL_,
      title: "#kame",
      privacy_level: "SELF_ONLY",
      disable_comment: true,
      disable_duet: true,
      disable_stitch: true,
      brand_organic_toggle: false,
      brand_content_toggle: false,
      dry_run: false,
    });
  });

  it("wraps the post in vaixio.post.schedule when a time is given", () => {
    const req = buildTikTokRequest({ ...EMPTY_INPUT, videoUrl: URL_, scheduledAt: "2030-01-02T19:00" }, true);
    expect(req.tool).toBe("vaixio.post.schedule");
    expect(req.args).toEqual({
      tool_name: "tiktok.post.create",
      args: { mode: "inbox", media_type: "video", video_url: URL_ },
      scheduled_at: new Date("2030-01-02T19:00").toISOString(),
      dry_run: true,
    });
  });

  it("validates URL, privacy level for direct, and future schedule", () => {
    const now = new Date("2026-12-03T00:00:00Z");
    expect(validateInput({ ...EMPTY_INPUT, videoUrl: "http://x" }, now)).toContain("https://");
    expect(validateInput({ ...EMPTY_INPUT, videoUrl: URL_, mode: "direct" }, now)).toContain("公開範囲");
    expect(validateInput({ ...EMPTY_INPUT, videoUrl: URL_, scheduledAt: "2020-01-01T00:00" }, now)).toContain("未来");
    expect(validateInput({ ...EMPTY_INPUT, videoUrl: URL_, scheduledAt: "2030-01-01T00:00" }, now)).toBeUndefined();
    const direct = { ...EMPTY_INPUT, videoUrl: URL_, mode: "direct" as const, privacyLevel: "SELF_ONLY" };
    expect(validateInput({ ...direct, commercial: true }, now)).toBe(COMMERCIAL_INCOMPLETE_HINT);
    expect(validateInput({ ...direct, commercial: true, brandedContent: true }, now)).toContain("自分のみ");
    expect(validateInput({ ...direct, commercial: true, yourBrand: true }, now)).toBeUndefined();
  });

  it("blocks videos longer than the creator's max duration", () => {
    const now = new Date("2026-12-03T00:00:00Z");
    const input = { ...EMPTY_INPUT, videoUrl: URL_, videoDurationSec: 61 };
    expect(isTooLong(input, 60)).toBe(true);
    expect(validateInput(input, now, 60)).toContain("60秒");
    expect(validateInput({ ...input, videoDurationSec: 60 }, now, 60)).toBeUndefined();
    // 長さが読めない／上限が不明なら止めない（TikTok側でも検証される）
    expect(validateInput({ ...input, videoDurationSec: undefined }, now, 60)).toBeUndefined();
    expect(validateInput(input, now, undefined)).toBeUndefined();
  });

  it("detects commercial disclosure without a type only for direct posts", () => {
    const direct = { ...EMPTY_INPUT, mode: "direct" as const, commercial: true };
    expect(isCommercialIncomplete(direct)).toBe(true);
    expect(isCommercialIncomplete({ ...direct, yourBrand: true })).toBe(false);
    expect(isCommercialIncomplete({ ...direct, mode: "inbox" })).toBe(false);
  });
});
