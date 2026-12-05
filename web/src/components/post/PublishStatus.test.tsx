import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const callTool = vi.fn();
vi.mock("../../api/tools", () => ({
  callTool: (...args: unknown[]) => callTool(...args),
  describeToolError: (err: unknown) => String(err),
}));

import { POLL_INTERVAL_MS, PublishStatus } from "./PublishStatus";

describe("PublishStatus", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    callTool.mockReset();
  });
  afterEach(() => vi.useRealTimers());

  it("polls the status automatically until it is complete", async () => {
    callTool
      .mockResolvedValueOnce({ status: "PROCESSING_DOWNLOAD" })
      .mockResolvedValueOnce({ status: "PUBLISH_COMPLETE" });
    render(<PublishStatus publishId="p1" />);
    expect(screen.getByText(/数分かかることがあります/)).toBeTruthy();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS);
    });
    expect(screen.getByRole("status").textContent).toBe("TikTokが動画を取得中です");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS);
    });
    expect(screen.getByRole("status").textContent).toBe("投稿が完了しました");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS * 3);
    });
    expect(callTool).toHaveBeenCalledTimes(2);
    expect(callTool).toHaveBeenCalledWith("tiktok.post.status", { publish_id: "p1" });
  });
});
