import { listLineSenders } from "../../core/db/repositories/line-settings.js";
import * as repo from "../../core/db/repositories/reservations.js";
import { addDays, openSlots, type Period, type ReservationMenu, type ReservationOptions, startOfDay } from "../../core/domain/reservation.js";
import type { ErrorCode, ToolInvocationResult } from "../../core/domain/schemas.js";
import type { Router } from "../../core/router/index.js";
import { generateTraceId } from "../../core/telemetry/trace.js";

/** 空きの確認、予約の確定、取り消し（specs/line-reservation.md §2〜§4）。文面は reservation-messages.ts。 */
export const RESERVATION_TOOLS = ["google_calendar.freebusy.query", "google_calendar.event.create", "google_calendar.event.delete"];
const LINE_TOOLS = ["line.message.reply", "line.message.send"];
/** この先の予約を持てる数（いたずら防止） */
export const MAX_PER_USER = 3;
/** カレンダーに登録されなかったと言い切れる失敗 */
const CERTAIN: ErrorCode[] = ["AUTH_EXPIRED", "RATE_LIMITED", "INVALID_INPUT", "NOT_ALLOWED"];

export const reservationAvailable = (allowedTools: readonly string[]): boolean =>
  [...RESERVATION_TOOLS, ...LINE_TOOLS].every((tool) => allowedTools.includes(tool));

export interface ReservationContext {
  customerId: string;
  call(toolName: string, args: unknown, options?: { background?: boolean }): Promise<ToolInvocationResult>;
}

/** お客様の情報を扱うので、引数は記録に残さない。 */
export function reservationContext(router: Router, customer: string, customerId: string): ReservationContext {
  const traceId = generateTraceId();
  return {
    customerId,
    call: (toolName, args, options) =>
      router.handleToolCall({ toolName, args, customer, traceId, forceDryRun: false, allowInternal: true, privateArgs: true, background: options?.background }),
  };
}

const eventId = (reservationId: string): string => reservationId.replaceAll("-", "");

/** カレンダーの予定とVAIXIOの予約。確かめられなければ undefined（空きとして出さない）。 */
async function occupied(ctx: ReservationContext, options: ReservationOptions, from: string, days: number): Promise<{ busy: Period[]; taken: Period[] } | undefined> {
  const gap = options.bufferMinutes * 60_000;
  const start = new Date(startOfDay(from).getTime() - gap);
  const end = new Date(startOfDay(addDays(from, days)).getTime() + gap);
  const result = await ctx.call(
    "google_calendar.freebusy.query",
    { calendar_ids: [...new Set(options.busyCalendars)], time_min: start.toISOString(), time_max: end.toISOString() },
    { background: true },
  );
  if (!result.ok) return undefined;
  const { busy } = result.data as { busy: Array<{ start: string; end: string }> };
  return {
    busy: busy.map((b) => ({ start: new Date(b.start), end: new Date(b.end) })),
    taken: await repo.listTaken(ctx.customerId, start, end),
  };
}

/** from から days 日分の、空いている日と時刻。 */
export async function findOpenDays(
  ctx: ReservationContext,
  options: ReservationOptions,
  menu: ReservationMenu,
  from: string,
  days: number,
  now: Date,
): Promise<Array<{ day: string; slots: Date[] }> | undefined> {
  const found = await occupied(ctx, options, from, days);
  if (!found) return undefined;
  return Array.from({ length: days }, (_, i) => addDays(from, i))
    .map((day) => ({ day, slots: openSlots(options, menu.minutes, day, found.busy, found.taken, now) }))
    .filter((d) => d.slots.length > 0);
}

export type BookResult = { status: "booked"; reservation: repo.ReservationRecord } | { status: "taken" } | { status: "limit" } | { status: "unavailable" };

/** 空きをもう一度確かめ、時間を押さえてから、カレンダーに登録する。 */
export async function book(
  ctx: ReservationContext,
  input: { options: ReservationOptions; menu: ReservationMenu; day: string; startsAt: Date; guestName: string; userId: string; isStaff: boolean; now: Date },
): Promise<BookResult> {
  const { options, menu, startsAt, guestName } = input;
  const found = await occupied(ctx, options, input.day, 1);
  if (!found) return { status: "unavailable" };
  const open = openSlots(options, menu.minutes, input.day, found.busy, found.taken, input.now);
  if (!open.some((slot) => slot.getTime() === startsAt.getTime())) return { status: "taken" };

  const slot = { start: startsAt, end: new Date(startsAt.getTime() + menu.minutes * 60_000) };
  const held = await repo.holdReservation(
    { customerId: ctx.customerId, userId: input.userId, guestName, menuName: menu.name, slot, busy: found.busy, maxPerUser: input.isStaff ? null : MAX_PER_USER },
    input.now,
  );
  if (!held.ok) return { status: held.reason };
  const { reservation } = held;
  const created = await ctx.call("google_calendar.event.create", {
    event_id: eventId(reservation.id),
    summary: `${menu.name} ${guestName}様`,
    description: "LINEから予約（VAIXIO）\n取り消しは、VAIXIOの「LINE予約」の画面から行ってください。",
    start: slot.start.toISOString(),
    end: slot.end.toISOString(),
  });
  if (created.ok) {
    await repo.moveReservation(reservation.id, ["holding"], "booked");
    return { status: "booked", reservation: { ...reservation, status: "booked" } };
  }
  // 応答だけ届かなかった場合は登録されていることがある。消せたと確かめられるまで、時間は押さえたままにする
  if (CERTAIN.includes(created.error.code) || (await removeEvent(ctx, reservation.id))) await repo.moveReservation(reservation.id, ["holding"], "failed");
  return { status: "unavailable" };
}

async function removeEvent(ctx: ReservationContext, reservationId: string, background = false): Promise<boolean> {
  return (await ctx.call("google_calendar.event.delete", { event_id: eventId(reservationId) }, { background })).ok;
}

export async function cancel(ctx: ReservationContext, reservationId: string): Promise<"cancelled" | "closed" | "unavailable"> {
  if (!(await repo.moveReservation(reservationId, ["booked"], "cancelling"))) return "closed";
  if (await removeEvent(ctx, reservationId)) {
    await repo.moveReservation(reservationId, ["cancelling"], "cancelled");
    return "cancelled";
  }
  await repo.moveReservation(reservationId, ["cancelling"], "booked");
  return "unavailable";
}

/** 途中で止まった予約を片付ける。登録中だったものは成立させず、取り消し中だったものは取り消す。 */
export async function settleStuck(ctx: ReservationContext, reservation: repo.ReservationRecord): Promise<void> {
  if (!(await removeEvent(ctx, reservation.id, true))) return;
  await repo.moveReservation(reservation.id, [reservation.status], reservation.status === "holding" ? "failed" : "cancelled");
}

/** 登録されているスタッフに知らせる。届かなくても予約には影響させない。 */
export async function notifyStaff(ctx: ReservationContext, message: string, exceptUserId?: string): Promise<void> {
  const staff = (await listLineSenders(ctx.customerId)).filter((s) => s.userId !== exceptUserId);
  for (const { userId } of staff) await ctx.call("line.message.send", { to: userId, message }, { background: true });
}
