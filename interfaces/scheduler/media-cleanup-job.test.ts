import { describe, expect, it, vi } from "vitest";

const expireStaleLineDrafts = vi.fn();
const deleteMedia = vi.fn(async () => undefined);
const purgeExpiredMedia = vi.fn(async () => 2);
const findDuePosts = vi.fn(async (): Promise<unknown[]> => []);
const purgeVideos = vi.fn(async (_inUse: ReadonlySet<string>) => 1);

vi.mock("../../core/db/repositories/line-post-drafts.js", () => ({ expireStaleLineDrafts }));
vi.mock("../../core/media/media-store.js", () => ({ deleteMedia, purgeExpiredMedia }));
vi.mock("../../core/db/repositories/scheduled-posts.js", () => ({ findDuePosts }));
vi.mock("../media/video-store.js", async (original) => ({ ...(await original<object>()), purgeVideos }));
vi.mock("../../core/telemetry/logger.js", () => ({ log: vi.fn(async () => undefined) }));

const { runMediaCleanup } = await import("./media-cleanup-job.js");

describe("media cleanup job", () => {
  it("expires stale drafts, deletes their media immediately and purges expired files", async () => {
    expireStaleLineDrafts.mockResolvedValueOnce([{ media: [{ media_id: "a" }, { media_id: "b" }] }]);
    expect(await runMediaCleanup()).toEqual({ expiredDrafts: 1, purgedMedia: 2, purgedVideos: 1 });
    expect(deleteMedia).toHaveBeenCalledWith("a");
    expect(deleteMedia).toHaveBeenCalledWith("b");
  });

  it("keeps videos that a pending post still needs", async () => {
    const id = "v".repeat(43);
    expireStaleLineDrafts.mockResolvedValueOnce([]);
    findDuePosts.mockResolvedValueOnce([{ args: { video_url: `https://v.example.com/media/video/${id}/a.mp4` } }, { args: { video_url: "https://x.example.com/b.mp4" } }]);
    await runMediaCleanup();
    expect([...purgeVideos.mock.lastCall![0]]).toEqual([id]);
  });

  it("still purges files when the database is unavailable, but leaves videos alone", async () => {
    purgeVideos.mockClear();
    findDuePosts.mockRejectedValueOnce(new Error("DATABASE_URL が未設定です"));
    expireStaleLineDrafts.mockRejectedValueOnce(new Error("DATABASE_URL が未設定です"));
    expect(await runMediaCleanup()).toEqual({ expiredDrafts: 0, purgedMedia: 2, purgedVideos: 0 });
    expect(purgeVideos).not.toHaveBeenCalled();
  });
});
