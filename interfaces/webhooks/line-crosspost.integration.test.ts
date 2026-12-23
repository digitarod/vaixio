import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { LineDraft, LineDraftPatch, LineDraftStatus } from "../../core/db/repositories/line-post-drafts.js";
import type { CustomerConfig, OAuthTokenRecord } from "../../core/domain/schemas.js";

/**
 * 結合テスト: 本物の Router・本物のコネクタ・manifestのJSON Schemaを通して、
 * フローが渡す引数が各ツールの入力検証に通り、LINE/Instagram/GBP APIへ期待通りに届くことを確かめる。
 * 外部HTTPだけ fetch をスタブする。
 */
const config: CustomerConfig = {
  customer: "shop",
  mcp_path: "/mcp/shop",
  allowed_tools: [
    "line.content.save",
    "line.message.reply",
    "line.message.send",
    "instagram.post.create",
    "google_business_profile.post.create",
    "google_business_profile.photo.add",
  ],
  credentials: {},
  confirm_policy: { destructive: "dry_run_first" },
  audit: false,
  line_inbound: {
    allowed_senders: ["Ustaff"],
    targets: ["instagram", "google_business_profile"],
    google_business_profile: { account_id: "111", location_id: "222" },
    confirm: "line",
  },
};

vi.mock("../../core/registry/customer-config.js", () => ({ loadCustomerConfig: vi.fn(async (slug: string) => (slug === "shop" ? config : undefined)) }));
vi.mock("../../core/telemetry/logger.js", () => ({ log: vi.fn(async () => undefined) }));
vi.mock("../../core/auth-vault/token-store.js", () => ({
  getOAuthToken: vi.fn(async (_customer: string, platform: string): Promise<OAuthTokenRecord> => ({
    platform,
    customer: "shop",
    accessToken: `${platform}-token`,
    accountId: "ig-user-1",
    accountName: "shop",
    obtainedAt: new Date().toISOString(),
    expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
  })),
  saveOAuthToken: vi.fn(),
}));

const { loadConnectors } = await import("../../core/registry/index.js");
const { Router } = await import("../../core/router/index.js");
const { handleInboundEvent } = await import("./line-flow.js");

function png(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(33);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(bytes.buffer).setUint32(16, width);
  new DataView(bytes.buffer).setUint32(20, height);
  return bytes;
}

describe("LINE → Instagram/GBP crosspost through the real Router", () => {
  let dir: string;
  const requests: Array<{ url: string; body?: string }> = [];

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "vaixio-crosspost-"));
    process.env.VAIXIO_MEDIA_DIR = dir;
    process.env.VAIXIO_PUBLIC_BASE_URL = "https://vaixio.example.com";
    process.env.VAULT__SHOP__LINE = "line-channel-token";
    vi.stubGlobal("fetch", async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      requests.push({ url, body: init?.body === undefined ? undefined : String(init.body) });
      const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
      if (url.startsWith("https://api-data.line.me/")) return new Response(png(1080, 1080), { status: 200, headers: { "content-type": "image/png" } });
      if (url.startsWith("https://api.line.me/")) return json({});
      if (url.includes("graph.instagram.com") && url.includes("fields=status_code")) return json({ status_code: "FINISHED" });
      if (url.endsWith("/media_publish")) return json({ id: "ig-media-9" });
      if (url.includes("graph.instagram.com")) return json({ id: `container-${requests.length}` });
      if (url.endsWith("/localPosts")) return json({ name: "accounts/111/locations/222/localPosts/1", state: "LIVE" });
      if (url.endsWith("/locations/222/media")) return json({ name: "accounts/111/locations/222/media/1" });
      return new Response("unexpected", { status: 500 });
    });
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    delete process.env.VAIXIO_MEDIA_DIR;
    delete process.env.VAIXIO_PUBLIC_BASE_URL;
    delete process.env.VAULT__SHOP__LINE;
    await rm(dir, { recursive: true, force: true });
  });

  it("collects 2 images, confirms, and posts a carousel, a GBP post and an extra GBP photo", async () => {
    const router = new Router(await loadConnectors());
    let draft: LineDraft | undefined;
    const deps = {
      customerId: "c1",
      config: config.line_inbound!,
      callTool: (toolName: string, args: Record<string, unknown>) =>
        router.handleToolCall({ toolName, args, customer: "shop", traceId: "tr_it", forceDryRun: false }),
      drafts: {
        create: async (input: { customerId: string; senderId: string; expiresAt: Date }) => {
          draft = { id: "11111111-2222-3333-4444-555555555555", ...input, status: "collecting", caption: null, media: [], results: null, createdAt: new Date(), updatedAt: new Date() };
          return draft;
        },
        findOpen: async () => (draft && ["collecting", "awaiting_caption", "awaiting_confirm"].includes(draft.status) ? { ...draft } : undefined),
        get: async () => (draft ? { ...draft } : undefined),
        update: async (_id: string, patch: LineDraftPatch) => {
          draft = { ...draft!, ...patch } as LineDraft;
        },
        transition: async (_id: string, from: LineDraftStatus[], to: LineDraftStatus) => {
          if (!draft || !from.includes(draft.status)) return false;
          draft = { ...draft, status: to };
          return true;
        },
      },
      media: { setExpiry: async () => undefined, remove: async () => undefined },
      now: () => new Date(),
    };

    await handleInboundEvent({ kind: "image", userId: "Ustaff", replyToken: "rt1", messageId: "101", imageSet: { id: "s", index: 1, total: 2 }, external: false }, deps);
    await handleInboundEvent({ kind: "image", userId: "Ustaff", replyToken: "rt2", messageId: "102", imageSet: { id: "s", index: 2, total: 2 }, external: false }, deps);
    await handleInboundEvent({ kind: "text", userId: "Ustaff", replyToken: "rt3", text: "冬限定メニュー #カフェ" }, deps);
    expect(draft?.status).toBe("awaiting_confirm");
    await handleInboundEvent({ kind: "postback", userId: "Ustaff", replyToken: "rt4", data: `vaixio:post:${draft!.id}` }, deps);

    expect(draft?.results).toEqual([
      { target: "instagram", ok: true, id: "ig-media-9" },
      { target: "google_business_profile", ok: true, id: "accounts/111/locations/222/localPosts/1" },
      { target: "google_business_profile_photos", ok: true, message: "1枚をGoogleマップのお店の「写真」に追加しました" },
    ]);
    expect(draft?.status).toBe("posted");

    const mediaUrls = draft!.media.map((m) => m.url);
    expect(mediaUrls.every((u) => u.startsWith("https://vaixio.example.com/media/"))).toBe(true);

    const carousel = requests.find((r) => r.body?.includes("media_type=CAROUSEL"));
    expect(carousel).toBeDefined();
    const localPost = JSON.parse(requests.find((r) => r.url.endsWith("/localPosts"))!.body!);
    expect(localPost.media).toEqual([{ mediaFormat: "PHOTO", sourceUrl: mediaUrls[0] }]);
    const photo = JSON.parse(requests.find((r) => r.url.endsWith("/locations/222/media"))!.body!);
    expect(photo.sourceUrl).toBe(mediaUrls[1]);

    const replies = requests.filter((r) => r.url.endsWith("/message/reply")).map((r) => JSON.parse(r.body!));
    expect(replies).toHaveLength(3); // キャプション依頼・確認・「投稿しています」
    expect(replies[1].messages[0].quickReply.items[0].action).toMatchObject({ type: "postback", label: "投稿する" });
    const push = requests.find((r) => r.url.endsWith("/message/push"));
    expect(JSON.parse(push!.body!).to).toBe("Ustaff");
    expect(JSON.parse(push!.body!).messages[0].text).toContain("Googleの投稿の中には表示されません");
  });
});
