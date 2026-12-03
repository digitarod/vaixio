import { describe, expect, it } from "vitest";
import { buildTikTokRequest, EMPTY_INPUT, validateInput } from "./tiktok-post";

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
    expect(req.args).toEqual({ mode: "direct", media_type: "video", video_url: URL_, title: "#kame", privacy_level: "SELF_ONLY", dry_run: false });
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
  });
});
