import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TikTokPostForm } from "./TikTokPostForm";
import { uploadedVideoName } from "./tiktok-post";

const MB = 1024 * 1024;
const CREATOR = { creatorNickname: "Rod Digital", privacyLevelOptions: ["SELF_ONLY"] };
const URL_DONE = `https://v.example.com/media/video/${"a".repeat(43)}/${encodeURIComponent("春の新作.mp4")}`;

const json = (status: number, body: unknown) => ({ ok: status < 300, status, json: async () => body });
function file(name: string, size: number): File {
  const made = new File(["x"], name, { type: "video/mp4" });
  Object.defineProperty(made, "size", { value: size });
  return made;
}
const show = () =>
  render(<TikTokPostForm accountName="Rod Digital" creator={CREATOR} allowSchedule={false} maxUploadBytes={200 * MB} onScheduled={() => {}} />);
const picker = () => screen.getByLabelText(/^動画（/);

describe("video file selection", () => {
  beforeEach(() => {
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:local", revokeObjectURL: () => {} }));
  });
  afterEach(() => vi.unstubAllGlobals());

  it("sends the file in parts, keeps edits made meanwhile, and posts the public URL", async () => {
    let finish: (value: unknown) => void = () => {};
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(json(201, { id: "vid" }))
      .mockResolvedValueOnce(json(200, { received: 5 * MB }))
      .mockReturnValueOnce(new Promise((resolve) => (finish = resolve)))
      .mockResolvedValueOnce(json(200, { ok: true, data: { dry_run: true } }))
      .mockResolvedValueOnce(json(200, { ok: true, data: { publish_id: "p1" } }));
    vi.stubGlobal("fetch", fetchMock);
    const user = userEvent.setup();
    show();

    await user.upload(picker(), file("春の新作.mp4", 7 * MB));
    expect(await screen.findByText(/動画を送っています… 71%/)).toBeInTheDocument();
    expect(screen.getByLabelText("投稿する動画のプレビュー")).toHaveAttribute("src", "blob:local");
    await user.click(screen.getByRole("button", { name: "内容を確認" }));
    expect(screen.getByText(/送り終わるまでお待ちください/)).toBeInTheDocument();
    await user.type(screen.getByLabelText("キャプション（任意）"), "新作");

    finish(json(200, { received: 7 * MB, url: URL_DONE }));
    expect(await screen.findByText("動画の準備ができました")).toBeInTheDocument();
    expect(fetchMock.mock.calls.slice(1, 3).map(([url]) => url)).toEqual(["/dashboard-api/videos/vid?offset=0", `/dashboard-api/videos/vid?offset=${5 * MB}`]);

    await user.click(screen.getByRole("button", { name: "内容を確認" }));
    expect(await screen.findByLabelText("投稿内容の確認")).toHaveTextContent("春の新作.mp4");
    expect(JSON.parse(fetchMock.mock.calls[3][1].body)).toMatchObject({ video_url: URL_DONE, title: "新作", dry_run: true });
    await user.click(screen.getByRole("button", { name: "投稿する" }));
    expect(await screen.findByText("p1")).toBeInTheDocument();
    expect(screen.queryByText("動画の準備ができました")).not.toBeInTheDocument();
  });

  it("explains files it cannot take", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(json(201, { id: "vid" })).mockResolvedValueOnce(json(400, { error: "VIDEO_UNSUPPORTED" })));
    const user = userEvent.setup();
    show();
    await user.upload(picker(), file("big.mp4", 201 * MB));
    expect(screen.getByText("200MBまでの動画を選んでください")).toBeInTheDocument();
    expect(fetch).not.toHaveBeenCalled();
    await user.upload(picker(), file("a.mp4", 10));
    expect(await screen.findByText(/MP4かMOVの動画を選んでください/)).toBeInTheDocument();
  });

  it("lets the user switch to a URL", async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole("button", { name: "URLで指定する" }));
    expect(screen.getByLabelText("動画URL")).toHaveValue("");
    await user.click(screen.getByRole("button", { name: "動画ファイルを選ぶ" }));
    await waitFor(() => expect(picker()).toBeInTheDocument());
  });

  it("shows the original file name only for uploaded videos", () => {
    expect(uploadedVideoName(URL_DONE)).toBe("春の新作.mp4");
    expect(uploadedVideoName("https://digitarod.com/a.mp4")).toBeUndefined();
  });
});
