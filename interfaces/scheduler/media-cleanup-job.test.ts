import { describe, expect, it, vi } from "vitest";

const expireStaleLineDrafts = vi.fn();
const deleteMedia = vi.fn(async () => undefined);
const purgeExpiredMedia = vi.fn(async () => 2);

vi.mock("../../core/db/repositories/line-post-drafts.js", () => ({ expireStaleLineDrafts }));
vi.mock("../../core/media/media-store.js", () => ({ deleteMedia, purgeExpiredMedia }));
vi.mock("../../core/telemetry/logger.js", () => ({ log: vi.fn(async () => undefined) }));

const { runMediaCleanup } = await import("./media-cleanup-job.js");

describe("media cleanup job", () => {
  it("expires stale drafts, deletes their media immediately and purges expired files", async () => {
    expireStaleLineDrafts.mockResolvedValueOnce([{ media: [{ media_id: "a" }, { media_id: "b" }] }]);
    expect(await runMediaCleanup()).toEqual({ expiredDrafts: 1, purgedMedia: 2 });
    expect(deleteMedia).toHaveBeenCalledWith("a");
    expect(deleteMedia).toHaveBeenCalledWith("b");
  });

  it("still purges files when the database is unavailable", async () => {
    expireStaleLineDrafts.mockRejectedValueOnce(new Error("DATABASE_URL が未設定です"));
    expect(await runMediaCleanup()).toEqual({ expiredDrafts: 0, purgedMedia: 2 });
  });
});
