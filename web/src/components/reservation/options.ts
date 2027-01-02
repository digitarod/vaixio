import type { ReservationMenu, ReservationOptions } from "../../api/reservation";

export const WEEKDAYS = ["日", "月", "火", "水", "木", "金", "土"];
const DAY_MINUTES = 24 * 60;

export function toTime(minutes: number): string {
  const m = minutes % DAY_MINUTES;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

/** 終わりの 00:00 は、その日の24時として扱う。 */
export function toMinutes(time: string, isClose = false): number {
  const [h, m] = time.split(":").map(Number);
  const minutes = (h || 0) * 60 + (m || 0);
  return isClose && minutes === 0 ? DAY_MINUTES : minutes;
}

export function newMenu(existing: ReservationMenu[]): ReservationMenu {
  let id: string;
  do id = `m${Math.random().toString(36).slice(2, 10).padEnd(8, "0")}`;
  while (existing.some((m) => m.id === id));
  return { id, name: "", minutes: 60, price: null, active: true };
}

/** 保存できない入力の理由。問題なければ undefined。 */
export function optionsProblem(options: ReservationOptions): string | undefined {
  if (options.menus.some((m) => !m.name.trim())) return "メニューの名前を入力してください";
  if (options.menus.some((m) => !Number.isInteger(m.minutes) || m.minutes < 5 || m.minutes > 480)) return "メニューの所要時間は、5分から480分で入力してください";
  if (options.menus.some((m) => m.price !== null && (!Number.isInteger(m.price) || m.price < 0))) return "メニューの料金は、0以上の数字で入力してください";
  if (options.busyCalendars.length > 5) return "ほかに空きを調べるカレンダーは4つまでです";
  const wrong = options.hours.findIndex((h) => h !== null && h.open >= h.close);
  if (wrong >= 0) return `${WEEKDAYS[wrong]}曜日の終わりの時刻を、始まりより後にしてください`;
  return undefined;
}
