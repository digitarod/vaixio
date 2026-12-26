import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as scheduledPostsRepo from "../../core/db/repositories/scheduled-posts.js";
import type { Router } from "../../core/router/index.js";
import { confirmTikTokDelivery } from "./tiktok-delivery-check.js";

const post = { id: "sp-1", customerSlug: "sample-salon", toolName: "tiktok.post.create" };

function setup(...results: unknown[]) {
  const handleToolCall = vi.fn();
  for (const result of results) handleToolCall.mockResolvedValueOnce(result);
  const router = { handleToolCall } as unknown as Router;
  const markFailed = vi.spyOn(scheduledPostsRepo, "markScheduledPostFailed").mockResolvedValue(undefined);
  return { router, handleToolCall, markFailed };
}
const status = (value: string, extra = {}) => ({ ok: true, data: { status: value, ...extra } });

async function run(router: Router, target = post): Promise<void> {
  const done = confirmTikTokDelivery(router, target, { publish_id: "p1" }, "trace");
  await vi.runAllTimersAsync();
  await done;
}

describe("confirmTikTokDelivery", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("stops once the draft reached the inbox", async () => {
    const { router, handleToolCall, markFailed } = setup(status("PROCESSING_DOWNLOAD"), status("SEND_TO_USER_INBOX"));
    await run(router);
    expect(handleToolCall).toHaveBeenCalledTimes(2);
    expect(handleToolCall).toHaveBeenCalledWith(expect.objectContaining({ toolName: "tiktok.post.status", args: { publish_id: "p1" }, customer: "sample-salon" }));
    expect(markFailed).not.toHaveBeenCalled();
  });

  it("marks the post failed with TikTok's reason", async () => {
    const { router, markFailed } = setup(status("FAILED", { fail_reason: "video_pull_failed" }));
    await run(router);
    expect(markFailed).toHaveBeenCalledWith("sp-1", expect.stringContaining("video_pull_failed"));
  });

  it("keeps the post published when the result cannot be confirmed", async () => {
    const { router, handleToolCall, markFailed } = setup();
    handleToolCall.mockRejectedValue(new Error("network"));
    await run(router);
    expect(handleToolCall).toHaveBeenCalledTimes(5);
    expect(markFailed).not.toHaveBeenCalled();
  });

  it("ignores other tools", async () => {
    const { router, handleToolCall } = setup();
    await run(router, { ...post, toolName: "instagram.post.create" });
    expect(handleToolCall).not.toHaveBeenCalled();
  });
});
