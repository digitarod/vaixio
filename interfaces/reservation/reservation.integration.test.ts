import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { closeDb, getDb } from "../../core/db/client.js";
import { type CustomerRecord, upsertCustomer } from "../../core/db/repositories/customers.js";
import { saveLineKeys, upsertLineSender } from "../../core/db/repositories/line-settings.js";
import * as repo from "../../core/db/repositories/reservations.js";
import { reservations } from "../../core/db/schema.js";
import { DEFAULT_RESERVATION_OPTIONS, type ReservationOptions } from "../../core/domain/reservation.js";
import type { ErrorCode, ToolInvocationResult } from "../../core/domain/schemas.js";
import type { HandleToolCallOptions, Router } from "../../core/router/index.js";

const TOOLS = ["google_calendar.freebusy.query", "google_calendar.event.create", "google_calendar.event.delete", "line.message.send", "line.message.reply"];
let allowed = TOOLS;
vi.mock("../../core/registry/customer-config.js", () => ({
  loadCustomerConfig: vi.fn(async (customer: string) => ({ customer, display_name: "テスト店", allowed_tools: allowed })),
}));
const { handleReservationEvent } = await import("./reservation-flow.js");
const { runReservationCleanup } = await import("../scheduler/reservation-job.js");

interface Button { label: string; text?: string; postback_data?: string }
interface Sent { to: string; message: string; quick_reply?: Button[]; buttons?: { items: Button[] } }

const NOW = new Date("2027-01-08T00:00:00Z"); // 金曜 9時
const options = (patch: Partial<ReservationOptions> = {}): ReservationOptions => ({
  ...DEFAULT_RESERVATION_OPTIONS,
  hours: Array.from({ length: 7 }, () => ({ open: 600, close: 720 })),
  slotMinutes: 60,
  menus: [
    { id: "cut", name: "カット", minutes: 60, price: 4000, active: true },
    { id: "old", name: "終了", minutes: 60, price: null, active: false },
  ],
  ...patch,
});
const runIfDb = process.env.DATABASE_URL ? describe : describe.skip;

runIfDb("LINE予約（specs/line-reservation.md）", () => {
  let customer: CustomerRecord;
  let sent: Sent[];
  let events: Map<string, Record<string, unknown>>;
  let busy: Array<{ start: string; end: string }>;
  let fail: Record<string, ErrorCode>;
  let calls: HandleToolCallOptions[];
  let n = 0;

  const router = {
    handleToolCall: async (opts: HandleToolCallOptions): Promise<ToolInvocationResult> => {
      calls.push(opts);
      const args = opts.args as Record<string, unknown>;
      const code = fail[opts.toolName];
      if (code) return { ok: false, error: { code, message: "x", retriable: false, hint: "x" } };
      if (opts.toolName.endsWith("freebusy.query")) return { ok: true, data: { busy } };
      if (opts.toolName.endsWith("event.create")) events.set(args.event_id as string, args);
      else if (opts.toolName.endsWith("event.delete")) events.delete(args.event_id as string);
      else sent.push({ ...(args as unknown as Sent), to: (args.to as string) ?? "reply" });
      return { ok: true, data: {} };
    },
  } as unknown as Router;

  const text = (value: string, userId = "guest", now = NOW) =>
    handleReservationEvent(router, customer.slug, customer.id, { kind: "text", userId, replyToken: "rt", text: value }, userId.startsWith("staff"), now);
  const postback = (data: string, userId = "guest", now = NOW) =>
    handleReservationEvent(router, customer.slug, customer.id, { kind: "postback", userId, replyToken: "rt", data }, userId.startsWith("staff"), now);
  const replied = (): Sent => sent.filter((s) => s.to === "reply").at(-1)!;
  const find = (label: string, from = replied()): Button => {
    const item = [...(from.quick_reply ?? []), ...(from.buttons?.items ?? [])].find((i) => i.label === label);
    if (!item) throw new Error(`no button: ${label} / ${from.message}`);
    return item;
  };
  const press = (label: string, userId = "guest", now = NOW) => {
    const item = find(label);
    return item.postback_data ? postback(item.postback_data, userId, now) : text(item.text!, userId, now);
  };
  const reach = async (time = "10:00", userId = "guest") => {
    await text("予約", userId);
    for (const label of ["カット", "1/10(日)", time]) await press(label, userId);
  };
  const reserve = async (name: string, time = "10:00", userId = "guest") => {
    await reach(time, userId);
    await text(name, userId);
    await press("予約する", userId);
  };
  const rows = () => getDb().select().from(reservations).where(eq(reservations.customerId, customer.id));

  beforeEach(async () => {
    allowed = TOOLS;
    customer = await upsertCustomer(`test-reserve-${Date.now()}-${n++}`);
    await saveLineKeys(customer.id, { channelSecretEnc: "x", channelId: "1", accessTokenEnc: null, botName: "b" });
    await upsertLineSender(customer.id, "staff1", "一郎");
    await upsertLineSender(customer.id, "staff2", "二郎");
    await repo.saveReservationSettings(customer.id, true, options());
    [sent, busy, fail, calls, events] = [[], [], {}, [], new Map()];
  });
  afterAll(closeDb);

  it("ボタンとお名前だけで予約でき、カレンダーに入り、スタッフに知らせる", async () => {
    await text("予約");
    expect(replied().message).toContain("テスト店の予約を受け付けます");
    expect(replied().message).toContain("カット（60分・4,000円）");
    expect(replied().message).toContain("/privacy");
    expect(replied().quick_reply!.map((b) => b.label)).toEqual(["カット"]);
    await press("カット");
    await press("1/10(日)");
    expect(replied().quick_reply!.map((b) => b.label)).toEqual(["10:00", "11:00", "ほかの日"]);
    await press("11:00");
    await text("田中様");
    expect(replied().message).toContain("日時：1/10(日) 11:00\nメニュー：カット（60分）\nお名前：田中様");
    expect(events.size).toBe(0);
    await press("予約する");
    expect(replied().message).toContain("予約を受け付けました");
    expect([...events.values()]).toMatchObject([{ summary: "カット 田中様", start: "2027-01-10T02:00:00.000Z", end: "2027-01-10T03:00:00.000Z" }]);
    expect(sent.filter((s) => s.to !== "reply").map((s) => s.to).sort()).toEqual(["staff1", "staff2"]);
    expect(await rows()).toMatchObject([{ status: "booked", guestName: "田中" }]);
    expect(calls.every((c) => c.privateArgs && c.allowInternal)).toBe(true);
  });

  it("関係のない文章・機能の無いお店・受付を止めたお店では反応しない", async () => {
    expect(await text("予約したいのですが空いていますか")).toBe(false);
    expect(await postback("other:data")).toBe(false);
    allowed = TOOLS.filter((t) => !t.startsWith("google"));
    expect(await text("予約")).toBe(false);
    allowed = TOOLS;
    await repo.saveReservationSettings(customer.id, false, options());
    expect(await text("予約")).toBe(false);
    expect(sent).toEqual([]);
  });

  it("カレンダーの予定と予約済みの時間を出さず、2回目はお名前を聞かない", async () => {
    busy = [{ start: "2027-01-09T00:00:00+09:00", end: "2027-01-10T00:00:00+09:00" }];
    await reserve("田中");
    await text("予約");
    await press("カット");
    expect(replied().quick_reply!.map((b) => b.label)).not.toContain("1/9(土)");
    await press("1/10(日)");
    expect(replied().quick_reply!.map((b) => b.label)).toEqual(["11:00", "ほかの日"]);
    await press("11:00");
    expect(replied().message).toContain("お名前：田中様");
    await press("お名前を変える");
    await text("佐藤");
    expect(replied().message).toContain("お名前：佐藤様");
  });

  it("同時に確定しても1件だけ通り、埋まったことを伝える", async () => {
    await reach("10:00", "a");
    await text("A", "a");
    const first = find("予約する").postback_data!;
    await reach("10:00", "b");
    await text("B", "b");
    const second = find("予約する").postback_data!;
    await Promise.all([postback(first, "a"), postback(second, "b"), postback(first, "a")]);
    expect(events.size).toBe(1);
    expect(sent.filter((s) => s.message.includes("予約を受け付けました"))).toHaveLength(1);
    expect(sent.filter((s) => s.message.includes("先に埋まりました"))).toHaveLength(1);
  });

  it("確定の直前に埋まった・カレンダーを確かめられない時は、予約を入れない", async () => {
    await reach();
    await text("田中");
    busy = [{ start: "2027-01-10T01:00:00Z", end: "2027-01-10T01:30:00Z" }];
    await press("予約する");
    expect(replied().message).toContain("予約は入っていません");
    expect(replied().quick_reply!.map((b) => b.label)).toEqual(["11:00", "ほかの日"]);
    fail = { "google_calendar.freebusy.query": "UPSTREAM_DOWN" };
    await press("11:00");
    await text("田中");
    await press("予約する");
    expect(replied().message).toContain("受け付けられません");
    expect(await rows()).toEqual([]);
  });

  it("カレンダーに登録できなければ成立させず、登録されたか不明なら確かめるまで時間を押さえる", async () => {
    fail = { "google_calendar.event.create": "AUTH_EXPIRED" };
    await reserve("田中");
    expect(await rows()).toMatchObject([{ status: "failed" }]);
    fail = { "google_calendar.event.create": "UNKNOWN", "google_calendar.event.delete": "UPSTREAM_DOWN" };
    await reserve("田中");
    expect(replied().message).toContain("受け付けられません");
    expect((await rows()).map((r) => r.status).sort()).toEqual(["failed", "holding"]);
    fail = {};
    await runReservationCleanup(router, new Date(Date.now() + 10 * 60_000));
    expect((await rows()).map((r) => r.status)).toEqual(["failed", "failed"]);
  });

  it("本人だけが締め切りまで取り消せて、空きに戻る", async () => {
    await reserve("田中");
    const id = (await rows())[0].id;
    await postback(`vaixio:rs:cancelok:${id}`, "other");
    await text("予約確認", "guest");
    await press("1/10(日) 10:00を取消");
    const ok = find("取り消す").postback_data!;
    await postback(ok, "guest", new Date("2027-01-09T12:01:00Z"));
    expect(replied().message).toContain("締め切りを過ぎています");
    expect(events.size).toBe(1);
    fail = { "google_calendar.event.delete": "UPSTREAM_DOWN" };
    await postback(ok);
    expect(replied().message).toContain("取り消せませんでした");
    fail = {};
    await postback(ok);
    expect(replied().message).toBe("予約を取り消しました。");
    expect(events.size).toBe(0);
    expect(sent.filter((s) => s.message.includes("取り消されました")).map((s) => s.to).sort()).toEqual(["staff1", "staff2"]);
    await text("予約確認");
    expect(replied().message).toBe("これからの予約はありません。");
  });

  it("お客様は3件まで。スタッフは代わりに何件でも入れられ、本人には通知しない", async () => {
    await repo.saveReservationSettings(customer.id, true, options({ capacity: 20 }));
    for (let i = 0; i < 4; i++) await reserveAgain("guest", "田中", i === 0);
    expect(replied().message).toContain("3件まで");
    sent = [];
    for (let i = 0; i < 4; i++) await reserve(`客${i}`, "11:00", "staff1");
    expect((await rows()).filter((r) => r.userId === "staff1" && r.status === "booked")).toHaveLength(4);
    expect(new Set(sent.filter((s) => s.to !== "reply").map((s) => s.to))).toEqual(new Set(["staff2"]));
  });
  const reserveAgain = async (userId: string, name: string, first: boolean) => {
    await reach("10:00", userId);
    if (first) await text(name, userId);
    await press("予約する", userId);
  };

  it("長いお名前を断り、やめる・期限切れ・終わったメニューでは予約しない", async () => {
    await reach();
    await text("あ".repeat(31));
    expect(replied().message).toContain("30文字まで");
    await text("やめる");
    expect(replied().message).toBe("予約をやめました。");
    expect(await text("田中")).toBe(false);
    await reach();
    await text("田中");
    await press("予約する", "guest", new Date(NOW.getTime() + 31 * 60_000));
    expect(replied().message).toContain("期限が切れています");
    await postback("vaixio:rs:menu:old:2027-01-10");
    expect(replied().message).toContain("今は選べません");
    await postback("vaixio:rs:day:cut:2027-99-99:0");
    expect(replied().message).toContain("期限が切れています");
    expect(await rows()).toEqual([]);
  });

  it("ボタンが多い日は分けて出し、LINEの上限を超えない", async () => {
    await repo.saveReservationSettings(customer.id, true, options({ slotMinutes: 15, hours: Array.from({ length: 7 }, () => ({ open: 540, close: 1200 })) }));
    await text("予約");
    await press("カット");
    expect(replied().quick_reply!.length).toBeLessThanOrEqual(13);
    await press("その先の日");
    expect(replied().quick_reply![0].label).toBe("1/19(火)");
    await press("1/19(火)");
    expect(replied().quick_reply!.length).toBeLessThanOrEqual(13);
    await press("もっと遅い時間");
    expect(replied().quick_reply![0].label).toBe("11:45");
  });

  it("1年たった予約からお名前とユーザーIDを消す", async () => {
    await reserve("田中");
    await runReservationCleanup(router, new Date("2028-01-09T00:00:00Z"));
    expect(await rows()).toMatchObject([{ guestName: "田中" }]);
    await runReservationCleanup(router, new Date("2028-01-11T00:00:00Z"));
    expect(await rows()).toMatchObject([{ guestName: null, userId: null, menuName: "カット" }]);
  });
});
