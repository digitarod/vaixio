import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TikTokPostForm } from "./TikTokPostForm";

function mockFetch(responses: Array<{ status: number; body: unknown }>) {
  const fn = vi.fn();
  for (const r of responses) fn.mockResolvedValueOnce({ ok: r.status < 300, status: r.status, json: async () => r.body });
  vi.stubGlobal("fetch", fn);
  return fn;
}

const CREATOR = { creatorNickname: "Rod Digital", privacyLevelOptions: ["PUBLIC_TO_EVERYONE", "SELF_ONLY"], duetDisabled: true };

const bodyOf = (fn: ReturnType<typeof vi.fn>, i: number) => JSON.parse(fn.mock.calls[i][1].body as string);

describe("TikTokPostForm", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("previews with dry_run first, then posts the same content", async () => {
    const fetchMock = mockFetch([
      { status: 200, body: { ok: true, data: { dry_run: true, notes: ["inboxではキャプションは使われません"] } } },
      { status: 200, body: { ok: true, data: { publish_id: "v_inbox_1" } } },
    ]);
    const user = userEvent.setup();
    render(<TikTokPostForm accountName="Rod Digital" creator={CREATOR} allowSchedule onScheduled={() => {}} />);

    await user.type(screen.getByLabelText("動画URL"), "https://digitarod.com/wp-content/uploads/a.mp4");
    await user.click(screen.getByRole("button", { name: "内容を確認" }));

    expect(await screen.findByLabelText("投稿内容の確認")).toHaveTextContent("TikTok「Rod Digital」");
    expect(screen.getByText("inboxではキャプションは使われません")).toBeInTheDocument();
    expect(fetchMock.mock.calls[0][0]).toBe("/dashboard-api/tools/tiktok.post.create");
    expect(bodyOf(fetchMock, 0)).toMatchObject({ mode: "inbox", dry_run: true });

    await user.click(screen.getByRole("button", { name: "投稿する" }));
    expect(await screen.findByText("v_inbox_1")).toBeInTheDocument();
    expect(bodyOf(fetchMock, 1)).toMatchObject({ mode: "inbox", dry_run: false });
  });

  it("shows the server's reason and hint when TikTok refuses", async () => {
    mockFetch([
      { status: 200, body: { ok: true, data: { dry_run: true } } },
      { status: 403, body: { error: "NOT_ALLOWED", message: "非公開アカウントのみ", hint: "アカウントを非公開にしてください" } },
    ]);
    const user = userEvent.setup();
    render(<TikTokPostForm accountName="Rod Digital" creator={CREATOR} allowSchedule onScheduled={() => {}} />);

    await user.type(screen.getByLabelText("動画URL"), "https://digitarod.com/wp-content/uploads/a.mp4");
    await user.click(screen.getByRole("button", { name: "内容を確認" }));
    await user.click(await screen.findByRole("button", { name: "投稿する" }));

    expect(await screen.findByText("非公開アカウントのみ（アカウントを非公開にしてください）")).toBeInTheDocument();
  });

  it("requires a new preview after the input changes, and blocks direct posts without privacy", async () => {
    const fetchMock = mockFetch([{ status: 200, body: { ok: true, data: { dry_run: true } } }]);
    const user = userEvent.setup();
    render(<TikTokPostForm accountName="Rod Digital" creator={CREATOR} allowSchedule={false} onScheduled={() => {}} />);

    expect(screen.queryByLabelText("予約日時（任意）")).not.toBeInTheDocument();
    await user.type(screen.getByLabelText("動画URL"), "https://digitarod.com/wp-content/uploads/a.mp4");
    await user.click(screen.getByRole("button", { name: "内容を確認" }));
    await screen.findByRole("button", { name: "投稿する" });

    await user.selectOptions(screen.getByLabelText("投稿方法"), "direct");
    expect(screen.queryByRole("button", { name: "投稿する" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "内容を確認" }));
    expect(await screen.findByText("直接投稿では公開範囲を選んでください")).toBeInTheDocument();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  });

  it("direct post: interactions default off, disabled ones are locked, disclosure and consent are shown", async () => {
    const fetchMock = mockFetch([{ status: 200, body: { ok: true, data: { dry_run: true } } }]);
    const user = userEvent.setup();
    render(<TikTokPostForm accountName="Rod Digital" creator={CREATOR} allowSchedule={false} onScheduled={() => {}} />);

    await user.type(screen.getByLabelText("動画URL"), "https://digitarod.com/wp-content/uploads/a.mp4");
    expect(screen.getByLabelText("投稿する動画のプレビュー")).toHaveAttribute("src", "https://digitarod.com/wp-content/uploads/a.mp4");
    await user.selectOptions(screen.getByLabelText("投稿方法"), "direct");
    await user.selectOptions(screen.getByLabelText("公開範囲"), "PUBLIC_TO_EVERYONE");

    expect(screen.getByLabelText("コメントを許可")).not.toBeChecked();
    expect(screen.getByLabelText(/デュエットを許可/)).toBeDisabled();
    await user.click(screen.getByLabelText("コメントを許可"));

    await user.click(screen.getByLabelText(/商業目的のコンテンツです/));
    // ガイドライン: 種類が未選択のあいだは投稿ボタンを押せず、ホバーで理由が出る
    const confirm = screen.getByRole("button", { name: "内容を確認" });
    expect(confirm).toBeDisabled();
    expect(confirm.parentElement).toHaveAttribute("title", "自分の宣伝か、第三者の宣伝か（または両方か）を選ぶ必要があります。");

    await user.click(screen.getByLabelText(/ブランドコンテンツ/));
    expect(screen.getByText(/有料パートナーシップ」のラベル/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "内容を確認" }));

    expect(await screen.findByRole("link", { name: "ブランドコンテンツポリシー" })).toBeInTheDocument();
    expect(bodyOf(fetchMock, 0)).toMatchObject({
      mode: "direct",
      privacy_level: "PUBLIC_TO_EVERYONE",
      disable_comment: false,
      disable_duet: true,
      disable_stitch: true,
      brand_organic_toggle: false,
      brand_content_toggle: true,
      dry_run: true,
    });
  });
});
