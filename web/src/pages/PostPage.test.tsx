import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PostPage } from "./PostPage";

// jsdomは画像を描けないので、変換だけ置き換える（実際の変換は e2e/photo-post.spec.ts で確かめる）。
vi.mock("../lib/photo-file", async (original) => ({
  ...(await original<typeof import("../lib/photo-file")>()),
  preparePhoto: vi.fn(async (file: File) => ({ blob: new Blob(["jpeg"]), width: file.name.startsWith("tall") ? 400 : 1000, height: 1000 })),
}));

const TIKTOK_TOOLS = ["tiktok.post.create", "tiktok.creator.info"];
const INSTAGRAM = { target: "instagram", connected: true, accountName: "acme_salon" };
const GOOGLE = { target: "google_business_profile", connected: true, accountName: "Acme" };
const LOCATION = { accountId: "1", locationId: "2", name: "本店" };

let posts: Array<Record<string, unknown>> = [];
let photoCount = 0;

function mockApi({ tools = [] as string[], targets = [] as unknown[], outcomes = [] as unknown[] }) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body });
      if (url.endsWith("/tools")) return ok({ tools });
      if (url.endsWith("/photo-post/options")) return ok({ targets });
      if (url.endsWith("/photo-post/locations")) return ok({ locations: [LOCATION] });
      if (url.endsWith("/photos")) return ok({ id: `p${++photoCount}`, width: 1000, height: 1000 });
      if (url.endsWith("/tools/tiktok.creator.info")) return ok({ ok: true, data: { creatorNickname: "Rod Digital", privacyLevelOptions: [] } });
      posts.push(JSON.parse(init?.body as string));
      const outcome = outcomes[posts.length - 1];
      if (outcome instanceof Error) throw outcome;
      return ok(outcome ?? { status: "posted", results: [] });
    }),
  );
}
const show = () => render(<MemoryRouter><PostPage /></MemoryRouter>);
const photo = (name: string) => new File(["x"], name, { type: "image/jpeg" });

describe("PostPage", () => {
  beforeEach(() => {
    posts = [];
    photoCount = 0;
    URL.createObjectURL = vi.fn(() => "blob:preview");
    URL.revokeObjectURL = vi.fn();
  });
  afterEach(() => vi.unstubAllGlobals());

  it("TikTokだけの契約では切り替えを出さず、これまでの画面を出す", async () => {
    mockApi({ tools: TIKTOK_TOOLS });
    show();
    expect(await screen.findByText("Rod Digital")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "写真" })).not.toBeInTheDocument();
  });

  it("両方の契約では切り替えられ、写真側の入力は残る", async () => {
    mockApi({ tools: TIKTOK_TOOLS, targets: [INSTAGRAM] });
    const user = userEvent.setup();
    show();
    await user.type(await screen.findByLabelText(/投稿文/), "新作");
    await user.click(screen.getByRole("button", { name: "TikTok動画" }));
    expect(await screen.findByText("Rod Digital")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "写真" }));
    expect(screen.getByLabelText(/投稿文/)).toHaveValue("新作");
  });

  it("確認してから投稿し、失敗した投稿先だけをやり直せる", async () => {
    const posted = { status: "posted", results: [] };
    mockApi({
      targets: [INSTAGRAM, GOOGLE],
      outcomes: [posted, { status: "partially_failed", results: [{ target: "instagram", ok: true }, { target: "google_business_profile", ok: false, error_code: "UPSTREAM_DOWN" }] }],
    });
    const user = userEvent.setup();
    show();
    await user.upload(await screen.findByLabelText(/^写真（/), [photo("a.jpg"), photo("tall.jpg")]);
    expect(await screen.findByAltText("2枚目")).toBeInTheDocument();
    expect(screen.getByText(/^2枚目は縦長か横長/)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByLabelText("Googleの店舗")).toHaveValue("1/2"));
    await user.type(screen.getByLabelText(/投稿文/), "新作です");

    await user.click(screen.getByRole("button", { name: "内容を確認" }));
    const confirm = await screen.findByLabelText("投稿内容の確認");
    expect(confirm).toHaveTextContent("Instagram（@acme_salon）: 写真2枚をまとめた投稿（カルーセル）");
    expect(confirm).toHaveTextContent("「本店」の投稿（1枚目）と、お店の「写真」への追加（残り1枚）");
    expect(posts[0]).toEqual({
      photo_ids: ["p1", "p2"], caption: "新作です", targets: ["instagram", "google_business_profile"],
      google_location: { account_id: "1", location_id: "2" }, dry_run: true,
    });

    await user.click(screen.getByRole("button", { name: "投稿する" }));
    expect(await screen.findByLabelText("投稿の結果")).toHaveTextContent("Instagram: 投稿しました");
    expect(posts[1]).toMatchObject({ dry_run: false });
    expect(screen.getByLabelText("Instagram")).not.toBeChecked();
    expect(screen.getByLabelText("Googleビジネスプロフィール")).toBeChecked();
  });

  it("入力を変えたら確認をやり直させ、通信が切れたら再投稿を急がせない", async () => {
    mockApi({ targets: [INSTAGRAM], outcomes: [undefined, undefined, new TypeError("network")] });
    const user = userEvent.setup();
    show();
    await user.click(await screen.findByRole("button", { name: "内容を確認" }));
    expect(await screen.findByText("写真を選んでください")).toBeInTheDocument();
    await user.upload(screen.getByLabelText(/^写真（/), photo("a.jpg"));
    await screen.findByAltText("1枚目");
    await user.click(screen.getByRole("button", { name: "内容を確認" }));
    await screen.findByRole("button", { name: "投稿する" });
    await user.type(screen.getByLabelText(/投稿文/), "a");
    expect(screen.queryByRole("button", { name: "投稿する" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "内容を確認" }));
    await user.click(await screen.findByRole("button", { name: "投稿する" }));
    expect(await screen.findByText(/先に投稿先を確かめてください/)).toBeInTheDocument();
  });

  it("未連携の投稿先は選べず、連携へ案内する", async () => {
    mockApi({ targets: [{ ...INSTAGRAM, connected: false, accountName: null }] });
    show();
    expect(await screen.findByLabelText("Instagram")).toBeDisabled();
    expect(screen.getByRole("link", { name: "連携サービス" })).toHaveAttribute("href", "/connections");
  });
});
