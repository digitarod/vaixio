import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { closeDb, getDb } from "../../core/db/client.js";
import { type CustomerRecord, upsertCustomer } from "../../core/db/repositories/customers.js";
import { purgeOldReviews, setReviewNotice } from "../../core/db/repositories/google-reviews.js";
import { findLineSettings, saveLineKeys, upsertLineSender } from "../../core/db/repositories/line-settings.js";
import { googleReviews } from "../../core/db/schema.js";
import type { ToolInvocationResult } from "../../core/domain/schemas.js";
import type { Router } from "../../core/router/index.js";

const TOOLS = [
  "google_business_profile.review.list",
  "google_business_profile.review.reply",
  "ai_writer.review_reply.suggest",
  "line.message.send",
  "line.message.reply",
];
let allowed = TOOLS;
vi.mock("../../core/registry/customer-config.js", () => ({
  loadCustomerConfig: vi.fn(async (customer: string) => ({ customer, display_name: "テスト店", allowed_tools: allowed })),
}));
const { handleReviewEvent } = await import("./review-flow.js");
const { runReviewNotices } = await import("../scheduler/review-notice-job.js");

interface GoogleReview { reviewId: string; starRating: string; comment?: string; reviewerName?: string; createTime: string; reply?: string }
interface Sent { to: string; message: string; buttons?: { items: Array<{ label: string; postback_data: string }> } }

const NOON = new Date("2027-01-10T03:00:00Z"); // 日本時間12時
const runIfDb = process.env.DATABASE_URL ? describe : describe.skip;

runIfDb("口コミの返信（specs/review-reply.md）", () => {
  let customer: CustomerRecord;
  let google: GoogleReview[];
  let sent: Sent[];
  let published: Array<{ reviewId: string; comment: string }>;
  let aiArgs: Array<Record<string, unknown>>;
  let fail: Record<string, string>;
  let n = 0;

  const router = {
    getCatalogFor: async (slug: string) => (slug === customer.slug ? allowed.map((name) => ({ definition: { name } })) : []),
    handleToolCall: async ({ toolName, args }: { toolName: string; args: Record<string, unknown> }): Promise<ToolInvocationResult> => {
      if (fail[toolName]) return { ok: false, error: { code: fail[toolName] as "UNKNOWN", message: "x", retriable: false, hint: "x" } };
      if (toolName.endsWith("review.list")) return { ok: true, data: { reviews: google } };
      if (toolName.startsWith("line.")) {
        sent.push({ ...(args as unknown as Sent), to: (args.to as string) ?? "reply" });
        return { ok: true, data: {} };
      }
      if (toolName.startsWith("ai_writer.")) {
        aiArgs.push(args);
        return { ok: true, data: { reply: `AIの案${aiArgs.length}` } };
      }
      published.push({ reviewId: args.reviewId as string, comment: args.comment as string });
      google.find((r) => r.reviewId === args.reviewId)!.reply = args.comment as string;
      return { ok: true, data: { replied: true } };
    },
  } as unknown as Router;

  const text = (value: string, userId = "U1") => handleReviewEvent(router, customer.slug, customer.id, { kind: "text", userId, replyToken: "rt", text: value });
  const press = (label: string, from = last(), userId = "U1") => {
    const item = from.buttons?.items.find((i) => i.label === label);
    if (!item) throw new Error(`no button: ${label}`);
    return handleReviewEvent(router, customer.slug, customer.id, { kind: "postback", userId, replyToken: "rt", data: item.postback_data });
  };
  const last = () => sent[sent.length - 1];
  const review = (id: string, createTime: string, extra: Partial<GoogleReview> = {}): GoogleReview => ({
    reviewId: id, starRating: "FOUR", comment: `本文${id}`, reviewerName: "山田", createTime, ...extra,
  });

  beforeEach(async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "test");
    allowed = TOOLS;
    customer = await upsertCustomer(`test-review-${Date.now()}-${n++}`);
    await saveLineKeys(customer.id, { channelSecretEnc: "x", channelId: "1", accessTokenEnc: null, botName: "b" }, {
      targets: ["google_business_profile"], googleLocation: { account_id: "1", location_id: "2", name: "店" }, confirm: true,
    });
    await upsertLineSender(customer.id, "U1", "一郎");
    await upsertLineSender(customer.id, "U2", "二郎");
    await setReviewNotice(customer.id, new Date("2027-01-10T00:00:00Z"));
    google = [review("new", "2027-01-10T01:00:00Z"), review("old", "2027-01-09T00:00:00Z")];
    [sent, published, aiArgs, fail] = [[], [], [], {}];
  });
  afterAll(async () => {
    vi.unstubAllEnvs();
    await closeDb();
  });

  it("オンにした後の口コミだけを全員に1回知らせ、書いた人の名前はAIに送らない", async () => {
    await runReviewNotices(router, NOON);
    await runReviewNotices(router, NOON);
    expect(sent.map((s) => s.to).sort()).toEqual(["U1", "U2"]);
    expect(sent[0].message).toContain("★★★★☆ 山田さん\n「本文new」");
    expect(sent[0].message).toContain("AIの案1");
    expect(aiArgs).toEqual([{ rating: 4, comment: "本文new", shop_name: customer.displayName ?? undefined }].map((a) => JSON.parse(JSON.stringify(a))));
    expect(published).toEqual([]);
    expect((await findLineSettings(customer.slug))?.reviewCheckedAt).toEqual(NOON);
  });

  it("夜は送らず、オフ・返信済み・機能が無いお店にも送らない", async () => {
    await runReviewNotices(router, new Date("2027-01-10T13:00:00Z")); // 22時
    allowed = TOOLS.filter((t) => !t.startsWith("ai_writer"));
    await runReviewNotices(router, NOON);
    allowed = TOOLS;
    google[0].reply = "済み";
    await runReviewNotices(router, NOON);
    delete google[0].reply;
    await setReviewNotice(customer.id, null);
    await runReviewNotices(router, NOON);
    expect(sent).toEqual([]);
  });

  it("送れなければ次の回でやり直し、失敗の理由を残す", async () => {
    fail = { "line.message.send": "RATE_LIMITED" };
    await runReviewNotices(router, NOON);
    expect((await findLineSettings(customer.slug))?.reviewError).toBe("LINE_SEND_FAILED");
    fail = {};
    await runReviewNotices(router, NOON);
    expect(sent).toHaveLength(2);
    expect(aiArgs).toHaveLength(1); // 案は作り直さない
    expect((await findLineSettings(customer.slug))?.reviewError).toBeNull();
    fail = { "google_business_profile.review.list": "AUTH_EXPIRED" };
    await runReviewNotices(router, NOON);
    expect((await findLineSettings(customer.slug))?.reviewError).toBe("AUTH_EXPIRED");
  });

  it("2人が同時に押しても、返信は1回だけ", async () => {
    await runReviewNotices(router, NOON);
    const notice = sent[0];
    await Promise.all([press("この内容で返信", notice, "U1"), press("この内容で返信", notice, "U2")]);
    expect(published).toEqual([{ reviewId: "new", comment: "AIの案1" }]);
    await press("返信しない", notice, "U2");
    expect(last().message).toContain("返信済み");
  });

  it("直した後は、前の案のボタンで返信しない", async () => {
    await runReviewNotices(router, NOON);
    const notice = sent[0];
    await press("AIに直してもらう", notice);
    expect(await text("もっと短く")).toBe(true);
    expect(aiArgs[1]).toMatchObject({ current: "AIの案1", instruction: "もっと短く" });
    await press("この内容で返信", notice, "U2");
    expect(published).toEqual([]);
    expect(last().message).toContain("AIの案2");
    await press("この内容で返信");
    expect(published).toEqual([{ reviewId: "new", comment: "AIの案2" }]);
  });

  it("自分で書いた文は変えず、確認してから返信する", async () => {
    await runReviewNotices(router, NOON);
    await press("自分で書く");
    await text("あ".repeat(1400));
    expect(last().message).toContain("長すぎます");
    await text("ご来店ありがとう!! \n またどうぞ");
    expect(published).toEqual([]);
    await press("この内容で返信");
    expect(published).toEqual([{ reviewId: "new", comment: "ご来店ありがとう!! \n またどうぞ" }]);
    expect(aiArgs).toHaveLength(1);
    expect(await text("次の文章")).toBe(false); // 終わった後は、写真の投稿の流れに渡す
  });

  it("「やめる」と写真で、文章の受け付けを終える", async () => {
    await runReviewNotices(router, NOON);
    await press("自分で書く");
    await text("やめる");
    expect(await text("普通の文")).toBe(false);
    await press("自分で書く", sent[0]);
    expect(await handleReviewEvent(router, customer.slug, customer.id, { kind: "image", userId: "U1", messageId: "1", external: false })).toBe(false);
    expect(await text("新メニューです")).toBe(false);
    expect(published).toEqual([]);
  });

  it("Googleで返信済みなら上書きせず、書き換えられていたら見せ直す", async () => {
    await runReviewNotices(router, NOON);
    google[0].comment = "やっぱり残念でした";
    await press("この内容で返信", sent[0]);
    expect(last().message).toContain("やっぱり残念でした");
    google[0].reply = "店長より";
    await press("この内容で返信");
    expect(last().message).toContain("すでに返信があります");
    expect(published).toEqual([]);
  });

  it("返信に失敗したら、もう一度押せる", async () => {
    await runReviewNotices(router, NOON);
    fail = { "google_business_profile.review.reply": "UPSTREAM_DOWN" };
    await press("この内容で返信", sent[0]);
    expect(last().message).toContain("返信できませんでした");
    fail = {};
    await press("この内容で返信", sent[0]);
    expect(published).toHaveLength(1);
  });

  it("「口コミ」で未返信を新しい順に出し、返信しないを選んだものは飛ばす。AIが無くても返信できる", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    await text("口コミ");
    expect(last().message).toContain("2件");
    expect(last().message).toContain("本文new");
    expect(last().buttons?.items.map((i) => i.label)).toEqual(["自分で書く", "返信しない"]);
    await runReviewNotices(router, NOON);
    expect(sent).toHaveLength(1); // 見た口コミを、あらためて知らせない
    await press("返信しない");
    await text("口コミ");
    expect(last().message).toContain("本文old");
    await press("自分で書く");
    await text("ありがとう");
    await press("この内容で返信");
    await text("口コミ");
    expect(last().message).toContain("返信していない口コミはありません");
    expect(aiArgs).toEqual([]);
  });

  it("ほかのお店の口コミは操作できない", async () => {
    await runReviewNotices(router, NOON);
    const other = await upsertCustomer(`test-review-other-${Date.now()}`);
    await saveLineKeys(other.id, { channelSecretEnc: "x", channelId: "1", accessTokenEnc: null, botName: "b" }, {
      targets: ["google_business_profile"], googleLocation: { account_id: "1", location_id: "2", name: "店" }, confirm: true,
    });
    const data = sent[0].buttons!.items[0].postback_data;
    await handleReviewEvent(router, other.slug, other.id, { kind: "postback", userId: "U9", replyToken: "rt", data });
    expect(published).toEqual([]);
    expect(last().message).toContain("期限が切れました");
  });

  it("30日で本文・名前・案を消し、「口コミ」でまた出せる", async () => {
    await runReviewNotices(router, NOON);
    await purgeOldReviews(new Date(Date.now() + 60_000));
    const [row] = await getDb().select().from(googleReviews).where(eq(googleReviews.customerId, customer.id));
    expect(row).toMatchObject({ status: "expired", comment: null, reviewerName: null, draft: null });
    await press("この内容で返信", sent[0]);
    expect(last().message).toContain("期限が切れました");
    await runReviewNotices(router, NOON);
    expect(sent).toHaveLength(3); // 通知はやり直さない
    await text("口コミ");
    expect(last().message).toContain("本文new");
  });
});
