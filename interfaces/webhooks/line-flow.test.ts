import { describe, expect, it } from "vitest";
import type { LineDraft, LineDraftPatch, LineDraftStatus } from "../../core/db/repositories/line-post-drafts.js";
import type { LineInboundConfig, ToolInvocationResult } from "../../core/domain/schemas.js";
import type { InboundEvent } from "./line-events.js";
import { type FlowDeps, handleInboundEvent } from "./line-flow.js";

const DRAFT_ID = "11111111-2222-3333-4444-555555555555";
const BASE_CONFIG: LineInboundConfig = {
  allowed_senders: ["Ustaff"],
  targets: ["instagram", "google_business_profile"],
  google_business_profile: { account_id: "111", location_id: "222" },
  confirm: "line",
};

function setup(config: LineInboundConfig = BASE_CONFIG, failing: Record<string, string> = {}) {
  let draft: LineDraft | undefined;
  const calls: Array<{ tool: string; args: Record<string, unknown> }> = [];
  const removed: string[] = [];
  const expiries: string[] = [];
  let mediaSeq = 0;

  const callTool = async (tool: string, args: Record<string, unknown>): Promise<ToolInvocationResult> => {
    calls.push({ tool, args });
    if (failing[tool]) return { ok: false, error: { code: failing[tool] as "AUTH_EXPIRED", message: "boom", retriable: false, hint: "h" } };
    if (tool === "line.content.save") {
      mediaSeq += 1;
      return { ok: true, data: { media_id: `m${mediaSeq}`, url: `https://v.example.com/media/m${mediaSeq}`, width: 1080, height: 1080 } };
    }
    if (tool === "instagram.post.create") return { ok: true, data: { media_id: "ig1", permalink: "https://www.instagram.com/p/ig1/" } };
    if (tool === "google_business_profile.post.create") return { ok: true, data: { post_name: "lp1", search_url: "https://local.google.com/place?id=1" } };
    return { ok: true, data: {} };
  };

  const deps: FlowDeps = {
    customerId: "c1",
    config,
    callTool,
    drafts: {
      create: async (input) => {
        draft = { id: DRAFT_ID, ...input, status: "collecting", caption: null, media: [], results: null, createdAt: new Date(), updatedAt: new Date() };
        return draft;
      },
      findOpen: async (_c, sender) =>
        draft && draft.senderId === sender && ["collecting", "awaiting_caption", "awaiting_confirm"].includes(draft.status) ? { ...draft } : undefined,
      get: async (id) => (draft && draft.id === id ? { ...draft } : undefined),
      update: async (_id, patch: LineDraftPatch) => {
        if (draft) draft = { ...draft, ...patch } as LineDraft;
      },
      transition: async (_id, from: LineDraftStatus[], to: LineDraftStatus) => {
        if (!draft || !from.includes(draft.status)) return false;
        draft = { ...draft, status: to };
        return true;
      },
    },
    media: {
      setExpiry: async (id) => {
        expiries.push(id);
      },
      remove: async (id) => {
        removed.push(id);
      },
    },
    now: () => new Date("2026-12-19T00:00:00Z"),
  };
  const send = (event: InboundEvent) => handleInboundEvent(event, deps);
  const replies = () => calls.filter((c) => c.tool === "line.message.reply").map((c) => c.args);
  return { deps, send, calls, replies, removed, expiries, draft: () => draft };
}

const image = (id: string, imageSet?: { id: string; index: number; total: number }): InboundEvent => ({
  kind: "image",
  userId: "Ustaff",
  replyToken: `rt-${id}`,
  messageId: id,
  imageSet,
  external: false,
});
const text = (t: string): InboundEvent => ({ kind: "text", userId: "Ustaff", replyToken: "rt-text", text: t });
const postback = (data: string, userId = "Ustaff"): InboundEvent => ({ kind: "postback", userId, replyToken: "rt-pb", data });

describe("LINE image crosspost flow", () => {
  it("collects a 3-image set, replies once when complete, then posts a carousel + GBP post + photos after confirm", async () => {
    const t = setup();
    // まとめ送信の順不同到着
    await t.send(image("103", { id: "set1", index: 3, total: 3 }));
    await t.send(image("101", { id: "set1", index: 1, total: 3 }));
    expect(t.replies()).toHaveLength(0);
    await t.send(image("102", { id: "set1", index: 2, total: 3 }));
    expect(t.replies()).toHaveLength(1);
    expect(t.replies()[0].message).toContain("写真を3枚受け取りました");
    expect(t.draft()?.media.map((m) => m.line_message_id)).toEqual(["101", "102", "103"]);

    await t.send(text("  冬の新メニューです  "));
    expect(t.draft()?.status).toBe("awaiting_confirm");
    const confirm = t.replies()[1];
    expect(confirm.message).toContain("Instagram：写真3枚（カルーセル投稿）");
    expect(confirm.message).toContain("残り2枚はGoogleマップのお店の「写真」に追加");
    expect(confirm.message).toContain("冬の新メニューです");
    expect(t.calls.some((c) => c.tool === "instagram.post.create")).toBe(false);

    await t.send(postback(`vaixio:post:${DRAFT_ID}`));
    const ig = t.calls.find((c) => c.tool === "instagram.post.create");
    expect(ig?.args).toEqual({
      caption: "冬の新メニューです",
      // 到着順に m1(103) m2(101) m3(102) が振られ、送信時の並び順 101,102,103 に並べ直される
      media: ["m2", "m3", "m1"].map((id) => ({ url: `https://v.example.com/media/${id}`, type: "image" })),
    });
    const gbp = t.calls.find((c) => c.tool === "google_business_profile.post.create");
    expect(gbp?.args).toMatchObject({ account_id: "111", location_id: "222", summary: "冬の新メニューです", photo_url: "https://v.example.com/media/m2" });
    expect(t.calls.filter((c) => c.tool === "google_business_profile.photo.add").map((c) => c.args.photo_url)).toEqual([
      "https://v.example.com/media/m3",
      "https://v.example.com/media/m1",
    ]);
    expect(t.draft()?.status).toBe("posted");
    expect(t.expiries).toHaveLength(3);
    const push = t.calls.find((c) => c.tool === "line.message.send");
    expect(push?.args.to).toBe("Ustaff");
    expect(push?.args.message).toContain("Instagram：投稿しました\nhttps://www.instagram.com/p/ig1/");
    expect(push?.args.message).toContain("（投稿）：投稿しました\nhttps://local.google.com/place?id=1");
  });

  it("does not post twice when 投稿する is pressed twice", async () => {
    const t = setup();
    await t.send(image("1"));
    await t.send(text("hello"));
    await t.send(postback(`vaixio:post:${DRAFT_ID}`));
    await t.send(postback(`vaixio:post:${DRAFT_ID}`));
    expect(t.calls.filter((c) => c.tool === "instagram.post.create")).toHaveLength(1);
    expect(t.replies().at(-1)?.message).toContain("すでに処理済み");
  });

  it("ignores duplicate deliveries of the same image", async () => {
    const t = setup();
    await t.send(image("1"));
    await t.send(image("1"));
    expect(t.calls.filter((c) => c.tool === "line.content.save")).toHaveLength(1);
  });

  it("ignores text when there is no open draft", async () => {
    const t = setup();
    await t.send(text("こんにちは"));
    expect(t.calls).toHaveLength(0);
  });

  it("cancels and deletes the media", async () => {
    const t = setup();
    await t.send(image("1"));
    await t.send(postback(`vaixio:cancel:${DRAFT_ID}`));
    expect(t.draft()?.status).toBe("cancelled");
    expect(t.removed).toEqual(["m1"]);
  });

  it("rejects postbacks from a different sender", async () => {
    const t = setup();
    await t.send(image("1"));
    await t.send(text("x"));
    await t.send(postback(`vaixio:post:${DRAFT_ID}`, "Uother"));
    expect(t.calls.some((c) => c.tool === "instagram.post.create")).toBe(false);
  });

  it("without a caption, adds every photo to GBP instead of a GBP post", async () => {
    const t = setup();
    await t.send(image("1", { id: "s", index: 1, total: 2 }));
    await t.send(image("2", { id: "s", index: 2, total: 2 }));
    await t.send(postback(`vaixio:nocaption:${DRAFT_ID}`));
    expect(t.replies().at(-1)?.message).toContain("写真2枚をGoogleマップのお店の「写真」に追加");
    await t.send(postback(`vaixio:post:${DRAFT_ID}`));
    expect(t.calls.some((c) => c.tool === "google_business_profile.post.create")).toBe(false);
    expect(t.calls.filter((c) => c.tool === "google_business_profile.photo.add")).toHaveLength(2);
    expect(t.calls.find((c) => c.tool === "instagram.post.create")?.args.caption).toBe("");
  });

  it("refuses more than 10 images", async () => {
    const t = setup();
    for (let i = 1; i <= 11; i += 1) await t.send(image(String(i)));
    expect(t.draft()?.media).toHaveLength(10);
    expect(t.replies().at(-1)?.message).toContain("10枚まで");
  });

  it("asks for a shorter caption when it exceeds the GBP limit", async () => {
    const t = setup();
    await t.send(image("1"));
    await t.send(text("あ".repeat(1501)));
    expect(t.draft()?.status).toBe("awaiting_caption");
    expect(t.replies().at(-1)?.message).toContain("1500文字まで");
  });

  it("reports partial failure and notifies the sender", async () => {
    const t = setup(BASE_CONFIG, { "google_business_profile.post.create": "AUTH_EXPIRED" });
    await t.send(image("1"));
    await t.send(text("x"));
    await t.send(postback(`vaixio:post:${DRAFT_ID}`));
    expect(t.draft()?.status).toBe("partially_failed");
    const push = t.calls.find((c) => c.tool === "line.message.send");
    expect(push?.args.message).toContain("Googleビジネスプロフィール（投稿）：失敗（連携の有効期限切れ");
  });

  it("posts without confirmation when confirm: none", async () => {
    const t = setup({ ...BASE_CONFIG, targets: ["instagram"], google_business_profile: undefined, confirm: "none" });
    await t.send(image("1"));
    await t.send(text("x"));
    expect(t.calls.some((c) => c.tool === "instagram.post.create")).toBe(true);
    expect(t.draft()?.status).toBe("posted");
  });

  it("warns about Instagram aspect ratio out of range", async () => {
    const t = setup();
    t.deps.callTool = (async (tool: string, args: Record<string, unknown>) => {
      t.calls.push({ tool, args });
      if (tool === "line.content.save") return { ok: true, data: { media_id: "m1", url: "https://v/m1", width: 1000, height: 3000 } };
      return { ok: true, data: {} };
    }) as FlowDeps["callTool"];
    await t.send(image("1"));
    await t.send(text("x"));
    expect(t.replies().at(-1)?.message).toContain("1枚目は縦横比がInstagramの範囲");
  });

  it("replies that videos are not supported", async () => {
    const t = setup();
    await t.send({ kind: "video", userId: "Ustaff", replyToken: "rt" });
    expect(t.replies()[0].message).toContain("動画には対応していません");
  });
});
