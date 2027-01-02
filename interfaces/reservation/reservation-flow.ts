import * as repo from "../../core/db/repositories/reservations.js";
import { addDays, canCancel, dayOf, lastDay, openSlots, type ReservationMenu, type ReservationOptions } from "../../core/domain/reservation.js";
import { loadCustomerConfig } from "../../core/registry/customer-config.js";
import type { Router } from "../../core/router/index.js";
import type { OutgoingMessage } from "../reviews/review-messages.js";
import type { InboundEvent } from "../webhooks/line-events.js";
import * as msg from "./reservation-messages.js";
import { book, cancel, findOpenDays, MAX_PER_USER, notifyStaff, type ReservationContext, reservationAvailable, reservationContext } from "./reservation-service.js";

/** お店のお客様とのLINE予約のやり取り（specs/line-reservation.md）。決まった言葉とボタン、お名前を聞いている間の文章だけに反応する。 */
const SESSION_TTL_MS = 30 * 60 * 1000;
/** 一度に空きを調べる日数 */
const DAYS_AT_ONCE = 14;

interface Flow extends ReservationContext {
  userId: string;
  isStaff: boolean;
  shopName: string | null;
  enabled: boolean;
  options: ReservationOptions;
  now: Date;
  /** important は、届かなければpushで送り直す（予約の確定・取り消しの結果だけ）。 */
  reply(message: OutgoingMessage, important?: boolean): Promise<void>;
}

/** 予約のやり取りとして扱ったら true。false なら何もしていない（内容も保存しない）。 */
export async function handleReservationEvent(
  router: Router,
  customer: string,
  customerId: string,
  event: InboundEvent,
  isStaff: boolean,
  now = new Date(),
): Promise<boolean> {
  if (event.kind === "image" || event.kind === "video") {
    // スタッフが写真を送ったら、次の文章は投稿文として扱う
    if (isStaff) await repo.endSession(customerId, event.userId);
    return false;
  }
  const isPostback = event.kind === "postback";
  if (isPostback && !msg.isReservationPostback(event.data)) return false;
  const keyword = !isPostback && (msg.isBookKeyword(event.text) ? "book" : msg.isListKeyword(event.text) ? "list" : undefined);
  const session = !isPostback && !keyword ? await repo.findSession(customerId, event.userId, now) : undefined;
  const naming = session && session.guestName === null ? session : undefined;
  if (!isPostback && !keyword && !naming) return false;

  const config = await loadCustomerConfig(customer);
  if (!config || !reservationAvailable(config.allowed_tools)) return false;
  const settings = await repo.findReservationSettings(customerId);
  if (!settings || (keyword === "book" && !settings.enabled)) return false;

  const ctx = reservationContext(router, customer, customerId);
  const flow: Flow = {
    ...ctx,
    ...settings,
    userId: event.userId,
    isStaff,
    shopName: config.display_name ?? null,
    now,
    reply: async (message, important) => {
      const args = { ...message };
      if (event.replyToken && (await ctx.call("line.message.reply", { reply_token: event.replyToken, ...args }, { background: true })).ok) return;
      if (important) await ctx.call("line.message.send", { to: event.userId, ...args }, { background: true });
    },
  };
  if (event.kind === "postback") await handleAction(flow, msg.parseReservationPostback(event.data));
  else if (keyword === "list") await flow.reply(msg.listMessage(await repo.listUserReservations(customerId, event.userId, now)));
  else if (keyword === "book") await start(flow);
  else if (naming) await receiveName(flow, naming, event.text.trim());
  return true;
}

async function start(flow: Flow): Promise<void> {
  await repo.endSession(flow.customerId, flow.userId);
  const menus = flow.options.menus.filter((m) => m.active);
  if (menus.length === 0) return flow.reply(msg.CLOSED);
  const privacyUrl = new URL("/privacy", process.env.VAIXIO_PUBLIC_BASE_URL || "https://vaixio.digitarod.com").toString();
  return flow.reply(msg.askMenu(flow.shopName, menus, privacyUrl, dayOf(flow.now)));
}

async function handleAction(flow: Flow, action: msg.ReservationAction | undefined): Promise<void> {
  if (!action) return flow.reply(msg.EXPIRED);
  // 受付を止めていても、入っている予約の取り消しはできる
  if (action.type === "keep") return flow.reply(msg.KEPT);
  if (action.type === "cancel" || action.type === "cancelok") return handleCancel(flow, action.id, action.type === "cancelok");
  if (action.type === "quit") {
    await repo.endSession(flow.customerId, flow.userId);
    return flow.reply(msg.QUIT);
  }
  if (!flow.enabled) return flow.reply(msg.CLOSED);
  if (action.type === "book") return confirm(flow, action.id);
  if (action.type === "rename") {
    const session = await repo.findSession(flow.customerId, flow.userId, flow.now);
    if (session?.id !== action.id) return flow.reply(msg.EXPIRED);
    await openSession(flow, session.menuId, session.startsAt, null);
    return flow.reply(msg.askName(flow.isStaff));
  }

  const menu = activeMenu(flow, action.menuId);
  if (!menu) return flow.reply(msg.MENU_GONE);
  if (action.type === "menu") return showDays(flow, menu, action.from);
  if (action.type === "day") return showTimes(flow, menu, action.day, action.offset);
  return chooseTime(flow, menu, action.startsAt);
}

const activeMenu = (flow: Flow, id: string): ReservationMenu | undefined => flow.options.menus.find((m) => m.id === id && m.active);
const openSession = (flow: Flow, menuId: string, startsAt: Date, guestName: string | null): Promise<repo.ReservationSession> =>
  repo.startSession({ customerId: flow.customerId, userId: flow.userId, menuId, startsAt, guestName, expiresAt: new Date(flow.now.getTime() + SESSION_TTL_MS) });

async function showDays(flow: Flow, menu: ReservationMenu, requested: string): Promise<void> {
  const today = dayOf(flow.now);
  const from = requested < today ? today : requested;
  const end = lastDay(flow.options, flow.now);
  if (from > end) return flow.reply(msg.askDay(menu, [], undefined));
  const found = await findOpenDays(flow, flow.options, menu, from, DAYS_AT_ONCE, flow.now);
  if (!found) return flow.reply(msg.UNAVAILABLE);
  const next = addDays(from, DAYS_AT_ONCE);
  return flow.reply(msg.askDay(menu, found.map((d) => d.day), next <= end ? next : undefined));
}

async function showTimes(flow: Flow, menu: ReservationMenu, day: string, offset: number, heading?: string): Promise<void> {
  const found = await findOpenDays(flow, flow.options, menu, day, 1, flow.now);
  if (!found) return flow.reply(msg.UNAVAILABLE);
  const slots = found[0]?.slots ?? [];
  return flow.reply(msg.askTime(menu, day, slots, offset < slots.length ? offset : 0, heading));
}

async function chooseTime(flow: Flow, menu: ReservationMenu, startsAt: Date): Promise<void> {
  const day = dayOf(startsAt);
  // 営業時間や締め切りに合わない時刻（古いボタン）は、ここで選び直してもらう。埋まっていないかは確定の時に確かめる
  const possible = openSlots(flow.options, menu.minutes, day, [], [], flow.now).some((s) => s.getTime() === startsAt.getTime());
  if (!possible) return showTimes(flow, menu, day, 0, "その時間は、今は選べません。");
  // スタッフは別のお客様の代わりに予約することが多いので、毎回お名前を聞く
  const name = flow.isStaff ? undefined : await repo.findLastGuestName(flow.customerId, flow.userId);
  const session = await openSession(flow, menu.id, startsAt, name ?? null);
  return flow.reply(name ? msg.askConfirm(menu, session) : msg.askName(flow.isStaff));
}

async function receiveName(flow: Flow, session: repo.ReservationSession, text: string): Promise<void> {
  if (msg.isQuit(text)) {
    await repo.endSession(flow.customerId, flow.userId);
    return flow.reply(msg.QUIT);
  }
  if (!flow.enabled) return flow.reply(msg.CLOSED);
  const problem = msg.nameProblem(text);
  if (problem) return flow.reply({ message: problem });
  const menu = activeMenu(flow, session.menuId);
  if (!menu) return flow.reply(msg.MENU_GONE);
  const name = text.replace(/\s*(様|さま)$/, "") || text;
  return flow.reply(msg.askConfirm(menu, await openSession(flow, menu.id, session.startsAt, name)));
}

async function confirm(flow: Flow, sessionId: string): Promise<void> {
  const session = await repo.takeSession(sessionId, flow.customerId, flow.userId, flow.now);
  if (!session?.guestName) return flow.reply(msg.EXPIRED);
  const menu = activeMenu(flow, session.menuId);
  if (!menu) return flow.reply(msg.MENU_GONE);
  const day = dayOf(session.startsAt);
  const result = await book(flow, {
    options: flow.options, menu, day, startsAt: session.startsAt, guestName: session.guestName, userId: flow.userId, isStaff: flow.isStaff, now: flow.now,
  });
  if (result.status === "taken") return showTimes(flow, menu, day, 0, "申し訳ありません。その時間は、先に埋まりました。予約は入っていません。");
  if (result.status === "limit") return flow.reply(msg.limitMessage(MAX_PER_USER));
  if (result.status === "unavailable") return flow.reply(msg.UNAVAILABLE, true);
  await flow.reply(msg.booked(result.reservation, flow.options.cancelHour), true);
  await notifyStaff(flow, msg.staffBooked(result.reservation), flow.userId);
}

async function handleCancel(flow: Flow, id: string, confirmed: boolean): Promise<void> {
  const reservation = await repo.getReservation(id, flow.customerId);
  // ほかの方の予約は、あることも伝えない
  if (!reservation || reservation.userId !== flow.userId || reservation.status !== "booked" || reservation.startsAt <= flow.now) return flow.reply(msg.CANCEL_CLOSED);
  if (!flow.isStaff && !canCancel(flow.options, reservation.startsAt, flow.now)) return flow.reply(msg.CANCEL_LATE);
  if (!confirmed) return flow.reply(msg.askCancel(reservation));
  const result = await cancel(flow, id);
  if (result === "closed") return flow.reply(msg.CANCEL_CLOSED);
  if (result === "unavailable") return flow.reply(msg.CANCEL_FAILED, true);
  await flow.reply(msg.CANCELLED, true);
  await notifyStaff(flow, msg.staffCancelled(reservation), flow.userId);
}
