import { z } from "zod";

/** LINE予約の設定の形と、空き時間の計算（specs/line-reservation.md §2）。時刻は日本時間で扱う。 */
const DAY_MIN = 24 * 60;
const MIN_MS = 60_000;
const JST_MS = 9 * 60 * MIN_MS;

const Hours = z
  .object({ open: z.number().int().min(0).max(DAY_MIN), close: z.number().int().min(0).max(DAY_MIN) })
  .refine((h) => h.open < h.close);

export const ReservationMenu = z.object({
  id: z.string().regex(/^[a-z0-9]{1,16}$/),
  name: z.string().trim().min(1).max(40),
  minutes: z.number().int().min(5).max(480),
  price: z.number().int().min(0).max(10_000_000).nullable(),
  active: z.boolean(),
});
export type ReservationMenu = z.infer<typeof ReservationMenu>;

export const ReservationOptions = z.object({
  hours: z.array(Hours.nullable()).length(7),
  menus: z
    .array(ReservationMenu)
    .max(12)
    .refine((menus) => new Set(menus.map((m) => m.id)).size === menus.length),
  busyCalendars: z.array(z.string().trim().min(1).max(200).regex(/^[\x21-\x7e]+$/)).min(1).max(5),
  slotMinutes: z.union([z.literal(15), z.literal(30), z.literal(60)]),
  bufferMinutes: z.number().int().min(0).max(120),
  capacity: z.number().int().min(1).max(20),
  leadHours: z.number().int().min(0).max(168),
  horizonDays: z.number().int().min(1).max(60),
  cancelHour: z.number().int().min(0).max(23),
});
export type ReservationOptions = z.infer<typeof ReservationOptions>;

const WEEKDAY = { open: 10 * 60, close: 19 * 60 };
export const DEFAULT_RESERVATION_OPTIONS: ReservationOptions = {
  hours: Array.from({ length: 7 }, () => WEEKDAY),
  menus: [],
  busyCalendars: ["primary"],
  slotMinutes: 30,
  bufferMinutes: 0,
  capacity: 1,
  leadHours: 3,
  horizonDays: 30,
  cancelHour: 21,
};

export interface Period {
  start: Date;
  end: Date;
}

/** 日本時間の日付（YYYY-MM-DD）。 */
export const dayOf = (at: Date): string => new Date(at.getTime() + JST_MS).toISOString().slice(0, 10);
export const startOfDay = (day: string): Date => new Date(`${day}T00:00:00+09:00`);
export const addDays = (day: string, days: number): string => dayOf(new Date(startOfDay(day).getTime() + days * DAY_MIN * MIN_MS));
export const weekdayOf = (day: string): number => new Date(`${day}T00:00:00Z`).getUTCDay();

/** 受け付ける最後の日。 */
export const lastDay = (options: ReservationOptions, now: Date): string => addDays(dayOf(now), options.horizonDays);

/** 同じ時間に重なっている予約の、一番多い時の数。 */
function peak(taken: Period[]): number {
  return Math.max(0, ...taken.map((t) => taken.filter((o) => o.start <= t.start && t.start < o.end).length));
}

/**
 * その日に予約を始められる時刻。busy はカレンダーの予定（1つでも重なれば不可）、
 * taken はVAIXIOで受けた予約（同時に受けられる数まで可）。どちらの前後にも準備時間を空ける。
 */
export function openSlots(options: ReservationOptions, minutes: number, day: string, busy: Period[], taken: Period[], now: Date): Date[] {
  const hours = options.hours[weekdayOf(day)];
  if (!hours || day > lastDay(options, now)) return [];
  const base = startOfDay(day).getTime();
  const earliest = now.getTime() + options.leadHours * 60 * MIN_MS;
  const slots: Date[] = [];
  for (let at = hours.open; at + minutes <= hours.close; at += options.slotMinutes) {
    const start = new Date(base + at * MIN_MS);
    if (start.getTime() < earliest) continue;
    if (isFree(options, { start, end: new Date(start.getTime() + minutes * MIN_MS) }, busy, taken)) slots.push(start);
  }
  return slots;
}

export function isFree(options: ReservationOptions, slot: Period, busy: Period[], taken: Period[]): boolean {
  const gap = options.bufferMinutes * MIN_MS;
  const near = (p: Period): boolean => slot.start.getTime() < p.end.getTime() + gap && slot.end.getTime() + gap > p.start.getTime();
  if (busy.some(near)) return false;
  // 予約の終わりを準備時間の分だけ延ばし、枠の中に切りそろえてから重なりを数える
  const overlapping = taken.filter(near).map((p) => ({
    start: new Date(Math.max(p.start.getTime(), slot.start.getTime())),
    end: new Date(p.end.getTime() + gap),
  }));
  return peak(overlapping) < options.capacity;
}

/** お客様が自分で取り消せるのは、前日の締め切りまで。 */
export function canCancel(options: ReservationOptions, startsAt: Date, now: Date): boolean {
  const deadline = startOfDay(addDays(dayOf(startsAt), -1)).getTime() + options.cancelHour * 60 * MIN_MS;
  return now.getTime() <= deadline;
}
