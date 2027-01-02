import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { closeDb, getDb } from "../../core/db/client.js";
import * as repo from "../../core/db/repositories/ai-answer.js";
import { countDay } from "../../core/db/repositories/ai-usage.js";
import { type CustomerRecord, upsertCustomer } from "../../core/db/repositories/customers.js";
import { saveLineKeys, upsertLineSender } from "../../core/db/repositories/line-settings.js";
import { saveReservationSettings } from "../../core/db/repositories/reservations.js";
import { aiAnswerSources, aiUsage } from "../../core/db/schema.js";
import { type AnswerResult, DEFAULT_ANSWER_OPTIONS } from "../../core/domain/ai-answer.js";
import { DEFAULT_RESERVATION_OPTIONS } from "../../core/domain/reservation.js";
import type { ToolInvocationResult } from "../../core/domain/schemas.js";
import type { HandleToolCallOptions, Router } from "../../core/router/index.js";

const TOOLS = ["ai_writer.answer.suggest", "google_sheets.sheet.read", "line.message.send", "line.message.reply", "google_calendar.freebusy.query", "google_calendar.event.create", "google_calendar.event.delete"];
let allowed = TOOLS;
vi.mock("../../core/registry/customer-config.js", () => ({
  loadCustomerConfig: vi.fn(async (customer: string) => ({ customer, display_name: "テスト店", allowed_tools: allowed })),
}));
const { createAnswerHandler } = await import("./answer-flow.js");
const { runAnswerJob } = await import("../scheduler/answer-job.js");
const { readSource, syncSources } = await import("./answer-sources.js");
const { reservationContext } = await import("../reservation/reservation-service.js");

const qa = [{ question: "駐車場は？", answer: "店の前に2台" }];
const SHEET = { kind: "sheet" as const, url: "https://docs.google.com/spreadsheets/d/x" };
const hours = (n: number) => n * 3600_000;
const fail: ToolInvocationResult = { ok: false, error: { code: "UPSTREAM_DOWN", message: "x", retriable: true, hint: "x" } };
const runIfDb = process.env.DATABASE_URL ? describe : describe.skip;

runIfDb("AIの自動応答（specs/line-ai-answer.md）", () => {
  let customer: CustomerRecord;
  let now: Date;
  let result: AnswerResult | "fail";
  let replyOk: boolean;
  let sheet: ToolInvocationResult;
  let calls: HandleToolCallOptions[];
  let handle: ReturnType<typeof createAnswerHandler>;
  let n = 0;

  const router = {
    handleToolCall: async (opts: HandleToolCallOptions): Promise<ToolInvocationResult> => {
      calls.push(opts);
      if (opts.toolName === "ai_writer.answer.suggest") return result === "fail" ? fail : { ok: true, data: result };
      if (opts.toolName === "google_sheets.sheet.read") return sheet;
      if (opts.toolName === "line.message.reply" && !replyOk) return fail;
      return { ok: true, data: {} };
    },
  } as unknown as Router;

  const argsOf = (tool: string) => calls.filter((c) => c.toolName === tool).map((c) => c.args as Record<string, never>);
  const asked = () => argsOf("ai_writer.answer.suggest") as unknown as Array<{ question: string; knowledge: string; history: unknown[]; now: string }>;
  const replies = () => argsOf("line.message.reply") as unknown as Array<{ message: string; quick_reply?: Array<{ label: string; text?: string; postback_data?: string }> }>;
  const pushes = () => argsOf("line.message.send") as unknown as Array<{ to: string; message: string }>;
  const settle = () => new Promise((r) => setTimeout(r, 500));
  const send = (text: string, userId = "guest", isStaff = false) => handle(customer.slug, customer.id, { kind: "text", userId, replyToken: "rt", text }, isStaff);
  const say = async (text: string, userId = "guest", isStaff = false) => {
    const handled = await send(text, userId, isStaff);
    await settle();
    return handled;
  };
  const pressStaff = async () => {
    await handle(customer.slug, customer.id, { kind: "postback", userId: "guest", replyToken: "rt", data: "vaixio:qa:staff" }, false);
    await settle();
  };
  const save = (enabled: boolean, patch = {}) => repo.saveAnswerSettings(customer.id, enabled, { ...DEFAULT_ANSWER_OPTIONS, qa, ...patch });

  beforeEach(async () => {
    allowed = TOOLS;
    customer = await upsertCustomer(`test-answer-${Date.now()}-${n++}`);
    await saveLineKeys(customer.id, { channelSecretEnc: "x", channelId: "1", accessTokenEnc: null, botName: "b" });
    await upsertLineSender(customer.id, "staff1", "一郎");
    await save(true);
    now = new Date("2027-01-08T00:00:00Z");
    [calls, replyOk, result] = [[], true, { kind: "answer", answer: "2台分あります。" }];
    handle = createAnswerHandler(router, 200, () => now);
  });
  afterAll(async () => {
    // 定期の読み直しのテストが、ほかの実行の資料を読まないようにする
    await getDb().delete(aiAnswerSources);
    await closeDb();
  });

  it("資料で答え、最初だけAIの返事だと伝え、直前のやり取りを渡す", async () => {
    expect(await say("駐車場はありますか？")).toBe(true);
    expect(asked()[0]).toMatchObject({ question: "駐車場はありますか？", knowledge: "- 質問: 駐車場は？ / 答え: 店の前に2台", history: [], now: "2027-01-08 09:00（金曜日）" });
    expect(replies()[0].message).toMatch(/^2台分あります。\n\n※AIによる自動の返事です。/);
    expect(replies()[0].quick_reply).toEqual([{ label: "スタッフに聞く", postback_data: "vaixio:qa:staff" }]);
    await say("大きい車も？");
    expect(asked()[1].history).toEqual([{ question: "駐車場はありますか？", answer: "2台分あります。" }]);
    expect(replies()[1].message).toBe("2台分あります。");
    now = new Date(now.getTime() + hours(0.6));
    await say("もう一度");
    expect(asked()[2].history).toEqual([]);
    expect(replies()[2].message).toContain("AIによる自動の返事");
    expect(pushes()).toEqual([]);
    expect(calls.every((c) => c.privateArgs)).toBe(true);
  });

  it("続けて届いた文章は、まとめて1回で答える", async () => {
    await Promise.all([send("すみません"), send("駐車場は？")]);
    await settle();
    expect(asked().map((a) => a.question)).toEqual(["すみません\n駐車場は？"]);
    expect(replies()).toHaveLength(1);
  });

  it("答えられない時はスタッフに引き継ぎ、12時間は返事をしない", async () => {
    result = { kind: "unknown", answer: "" };
    await say("ペットは入れますか？");
    expect(replies()[0].message).toContain("お店からの返事をお待ちください");
    expect(pushes()).toMatchObject([{ to: "staff1", message: expect.stringContaining("「ペットは入れますか？」") }]);
    expect(await repo.listUnanswered(customer.id)).toMatchObject([{ question: "ペットは入れますか？" }]);
    await say("まだですか？");
    expect(asked()).toHaveLength(1);
    expect(replies()).toHaveLength(1);
    now = new Date(now.getTime() + hours(12.1));
    result = { kind: "answer", answer: "はい。" };
    await say("駐車場は？");
    expect(replies()).toHaveLength(2);
  });

  it("「スタッフに聞く」で直前の質問を1回だけ引き継ぎ、画面から再開できる", async () => {
    await say("駐車場は？");
    await pressStaff();
    await pressStaff();
    expect(pushes()).toHaveLength(1);
    expect(pushes()[0].message).toContain("「駐車場は？」");
    expect(replies().at(-1)!.message).toContain("お店に伝えています");
    expect(await repo.countPaused(customer.id, now)).toBe(1);
    await repo.resumeAnswers(customer.id);
    await say("駐車場は？");
    expect(asked()).toHaveLength(2);
  });

  it("お礼には返事をせず、予約の依頼は受付中だけLINE予約へ案内する", async () => {
    result = { kind: "not_question", answer: "" };
    await say("ありがとう");
    expect([replies(), pushes()]).toEqual([[], []]);
    result = { kind: "booking", answer: "" };
    await saveReservationSettings(customer.id, true, DEFAULT_RESERVATION_OPTIONS);
    await say("予約したい");
    expect(replies()[0].quick_reply![0]).toEqual({ label: "予約する", text: "予約" });
    expect(pushes()).toEqual([]);
    await saveReservationSettings(customer.id, false, DEFAULT_RESERVATION_OPTIONS);
    await say("予約したい", "guest2");
    expect(pushes()).toHaveLength(1);
  });

  it("停止中・契約外・スタッフの普通の文章は扱わない", async () => {
    expect(await say("写真の説明です", "staff1", true)).toBe(false);
    await save(false);
    expect(await say("駐車場は？")).toBe(false);
    await save(true);
    allowed = TOOLS.slice(1);
    expect(await say("駐車場は？")).toBe(false);
    expect(calls).toEqual([]);
  });

  it("スタッフは「質問 」で試せて、引き継ぎもお知らせもしない", async () => {
    result = { kind: "unknown", answer: "" };
    expect(await say("質問　ペットは？", "staff1", true)).toBe(true);
    expect(asked()[0].question).toBe("ペットは？");
    expect(replies()[0].message).toContain("【確認用】資料に答えが無い質問");
    expect(pushes()).toEqual([]);
    expect(await repo.listUnanswered(customer.id)).toEqual([]);
  });

  it("失敗が3回続いたら止めてスタッフに1回だけ知らせ、時間をおいて再開する", async () => {
    result = "fail";
    for (const guest of ["a", "b", "c", "d"]) await say("駐車場は？", guest);
    expect(asked()).toHaveLength(3);
    expect(pushes().filter((p) => p.message.includes("続けて失敗"))).toHaveLength(1);
    now = new Date(now.getTime() + 11 * 60_000);
    result = { kind: "answer", answer: "2台です。" };
    await say("駐車場は？", "e");
    expect(replies().at(-1)!.message).toContain("2台です。");
  });

  it("答えを届けられなかった時は、質問をスタッフに引き継ぐ", async () => {
    replyOk = false;
    await say("駐車場は？");
    expect(pushes()).toHaveLength(1);
    expect(replies()).toHaveLength(1);
  });

  it("1人とお店の上限を超えたら返事をせず、お店の上限は1日1回だけ知らせる", async () => {
    for (let i = 0; i < 20; i++) await repo.countAnswerFor(customer.id, "many", "2027-01-08", 20, now);
    await say("駐車場は？", "many");
    expect(calls).toEqual([]);
    await getDb().insert(aiUsage).values({ customerId: customer.id, day: "2027-01-08", purpose: "answer", count: 100 });
    await say("駐車場は？", "a");
    await say("駐車場は？", "b");
    expect(asked()).toEqual([]);
    expect(replies()).toEqual([]);
    expect(pushes()).toHaveLength(1);
    expect(await countDay(customer.id, "2027-01-08", "answer")).toBe(100);
    now = new Date("2027-01-08T15:00:00Z"); // 日本時間の翌日
    await say("駐車場は？", "many");
    expect(asked()).toHaveLength(1);
  });

  it("1か月の上限を超えたら答えない", async () => {
    await getDb().insert(aiUsage).values(Array.from({ length: 10 }, (_, i) => ({ customerId: customer.id, day: `2027-01-1${i}`, purpose: "answer", count: 100 })));
    await say("駐車場は？");
    expect(asked()).toEqual([]);
  });

  it("スプレッドシートを読み、失敗したら前の内容で答え続け、1日続いたら1回知らせる", async () => {
    sheet = { ok: true, data: { name: "FAQ", rows: [["質問", "答え"], ["Wi-Fiは？", "あります"], ["", ""]] } };
    const ctx = reservationContext(router, customer.slug, customer.id);
    const read = await readSource(ctx, SHEET);
    expect(read).toEqual({ name: "FAQ", content: "- 質問: Wi-Fiは？ / 答え: あります" });
    await repo.addAnswerSource(customer.id, { config: SHEET, ...read });
    await syncSources(ctx, now);
    sheet = { ok: false, error: { code: "INVALID_INPUT", message: "x", retriable: false, hint: "共有を確かめてください" } };
    await runAnswerJob(router, now);
    expect(pushes()).toEqual([]);
    const later = new Date(now.getTime() + hours(25));
    await runAnswerJob(router, later);
    await runAnswerJob(router, later);
    expect(pushes()).toHaveLength(1);
    expect(pushes()[0].message).toContain("共有を確かめてください");
    await say("Wi-Fiは？");
    expect(asked()[0].knowledge).toContain("【FAQ】\n- 質問: Wi-Fiは？ / 答え: あります");
    sheet = { ok: true, data: { name: "FAQ", rows: [["質問", "答え"], ["長い", "あ".repeat(30_000)]] } };
    await syncSources(ctx, later);
    expect((await repo.listAnswerSources(customer.id))[0]).toMatchObject({ content: "- 質問: Wi-Fiは？ / 答え: あります", error: expect.stringContaining("30,000文字まで") });
  });

  it("資料は2つまでで、古いやり取りと質問は消える", async () => {
    const add = () => repo.addAnswerSource(customer.id, { config: SHEET, name: "n", content: "c" });
    expect((await Promise.all([add(), add(), add()])).filter(Boolean)).toHaveLength(2);
    await getDb().delete(aiAnswerSources).where(eq(aiAnswerSources.customerId, customer.id));
    await say("駐車場は？");
    await repo.addUnanswered(customer.id, "古い質問", now);
    await runAnswerJob(router, new Date(now.getTime() + hours(0.6)));
    expect((await repo.findAnswerSession(customer.id, "guest"))!.history).toEqual([]);
    expect(await repo.listUnanswered(customer.id)).toHaveLength(1);
    await runAnswerJob(router, new Date(now.getTime() + hours(24 * 31)));
    expect(await repo.findAnswerSession(customer.id, "guest")).toBeUndefined();
    expect(await repo.listUnanswered(customer.id)).toEqual([]);
  });
});
