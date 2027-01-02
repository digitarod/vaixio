import type { ReservationRecord, ReservationSession } from "../../core/db/repositories/reservations.js";
import { addDays, dayOf, type ReservationMenu, weekdayOf } from "../../core/domain/reservation.js";
import type { OutgoingMessage } from "../reviews/review-messages.js";

/** LINE予約でお客様とスタッフに送る文面とボタン（specs/line-reservation.md）。 */
type Button = { label: string; text?: string; postback_data?: string };

export type ReservationAction =
  | { type: "menu"; menuId: string; from: string }
  | { type: "day"; menuId: string; day: string; offset: number }
  | { type: "time"; menuId: string; startsAt: Date }
  | { type: "book"; id: string }
  | { type: "rename"; id: string }
  | { type: "quit"; id: string }
  | { type: "cancel"; id: string }
  | { type: "cancelok"; id: string }
  | { type: "keep" };

const PREFIX = "vaixio:rs:";
/** LINEのボタン（クイックリプライ）は13個まで。最後の1つを「続き」に使う */
const PAGE = 12;

export function parseReservationPostback(value: string): ReservationAction | undefined {
  if (!value.startsWith(PREFIX)) return undefined;
  const [type, a = "", b = "", c = ""] = value.slice(PREFIX.length).split(":");
  const menu = /^[a-z0-9]{1,16}$/.test(a);
  const day = /^\d{4}-\d{2}-\d{2}$/.test(b) && !Number.isNaN(Date.parse(b));
  if (type === "menu" && menu && day) return { type, menuId: a, from: b };
  if (type === "day" && menu && day && /^\d{1,3}$/.test(c)) return { type, menuId: a, day: b, offset: Number(c) };
  if (type === "time" && menu && /^\d{6,9}$/.test(b)) return { type, menuId: a, startsAt: new Date(Number(b) * 60_000) };
  if (type === "keep") return { type };
  const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(a);
  if (uuid && (type === "book" || type === "rename" || type === "quit" || type === "cancel" || type === "cancelok")) return { type, id: a };
  return undefined;
}

export const isReservationPostback = (value: string): boolean => value.startsWith(PREFIX);
export const isBookKeyword = (text: string): boolean => /^(予約|予約する|予約したい|よやく)$/.test(text.trim());
export const isListKeyword = (text: string): boolean => /^(予約確認|予約の確認|予約を確認)$/.test(text.trim());
export const isQuit = (text: string): boolean => text.trim() === "やめる";

const button = (label: string, data: string, text = label): Button => ({ label: truncate(label, 20), text, postback_data: PREFIX + data });
const AGAIN: Button = { label: "予約する", text: "予約" };
const LIST: Button = { label: "予約を確認", text: "予約確認" };

export function dayLabel(day: string): string {
  const [, month, date] = day.split("-").map(Number);
  return `${month}/${date}(${"日月火水木金土"[weekdayOf(day)]})`;
}
export const timeLabel = (at: Date): string => new Date(at.getTime() + 9 * 3600_000).toISOString().slice(11, 16);
const when = (r: { startsAt: Date }): string => `${dayLabel(dayOf(r.startsAt))} ${timeLabel(r.startsAt)}`;

export function askMenu(shopName: string | null, menus: ReservationMenu[], privacyUrl: string, today: string): OutgoingMessage {
  const lines = menus.map((m) => `・${m.name}（${m.minutes}分${m.price === null ? "" : `・${m.price.toLocaleString("ja-JP")}円`}）`);
  return {
    message: [
      `${shopName ? `${shopName}の` : ""}予約を受け付けます。メニューを選んでください。`,
      "",
      ...lines,
      "",
      "いただいたお名前と予約の内容は、予約の受付と管理のために使います。",
      privacyUrl,
    ].join("\n"),
    quick_reply: menus.map((m) => button(m.name, `menu:${m.id}:${today}`, truncate(m.name, 300))),
  };
}

/** next は、続きを調べ始める日。無ければ最後まで調べ終えている。 */
export function askDay(menu: ReservationMenu, days: string[], next: string | undefined): OutgoingMessage {
  const shown = days.slice(0, PAGE - 1);
  const more = days.length > shown.length ? days[shown.length] : next;
  const back = { label: "メニューに戻る", text: "予約" };
  const more_ = more ? [button("その先の日", `menu:${menu.id}:${more}`)] : [];
  if (shown.length === 0) {
    return { message: more ? `${dayLabel(addDays(more, -1))}までは、空いている時間がありません。` : "空いている時間が見つかりませんでした。お店に直接ご連絡ください。", quick_reply: [...more_, back] };
  }
  return { message: `「${menu.name}」ですね。日を選んでください。`, quick_reply: [...shown.map((d) => button(dayLabel(d), `day:${menu.id}:${d}:0`)), ...more_, back] };
}

export function askTime(menu: ReservationMenu, day: string, slots: Date[], offset: number, heading = ""): OutgoingMessage {
  const shown = slots.slice(offset, offset + PAGE - 1);
  const items = shown.map((s) => button(timeLabel(s), `time:${menu.id}:${s.getTime() / 60_000}`));
  if (slots.length > offset + shown.length) items.push(button("もっと遅い時間", `day:${menu.id}:${day}:${offset + shown.length}`));
  items.push(button("ほかの日", `menu:${menu.id}:${day}`));
  const body = shown.length > 0 ? `${dayLabel(day)}の空いている時間です。始まりの時刻を選んでください。` : `${dayLabel(day)}は、空いている時間がなくなりました。`;
  return { message: heading ? `${heading}\n${body}` : body, quick_reply: items };
}

export const askName = (isStaff: boolean): OutgoingMessage => ({
  message: isStaff ? "お客様のお名前を、このトークに送ってください（例：田中）。" : "お名前を、このトークに送ってください（例：田中）。",
  quick_reply: [{ label: "やめる", text: "やめる" }],
});

export function nameProblem(text: string): string | undefined {
  if (/[\r\n]/.test(text)) return "お名前だけを、1行で送ってください。";
  const length = [...text].length;
  return length >= 1 && length <= 30 ? undefined : "お名前は30文字までで送ってください。";
}

export function askConfirm(menu: ReservationMenu, session: ReservationSession): OutgoingMessage {
  return {
    message: ["この内容で予約しますか？", "", `日時：${when(session)}`, `メニュー：${menu.name}（${menu.minutes}分）`, `お名前：${session.guestName}様`].join("\n"),
    buttons: {
      text: "「予約する」を押すと、予約が確定します。",
      items: [button("予約する", `book:${session.id}`), button("お名前を変える", `rename:${session.id}`), button("やめる", `quit:${session.id}`)],
    },
  };
}

export const booked = (r: ReservationRecord, cancelHour: number): OutgoingMessage => ({
  message: ["予約を受け付けました。", "", summary(r), "", `取り消しは、前日の${cancelHour}時まで「予約確認」からできます。`].join("\n"),
  quick_reply: [LIST],
});
export const summary = (r: ReservationRecord): string => [`日時：${when(r)}〜${timeLabel(r.endsAt)}`, `メニュー：${r.menuName}`, `お名前：${r.guestName ?? ""}様`].join("\n");
export const staffBooked = (r: ReservationRecord): string => `LINEから予約が入りました。\n\n${summary(r)}`;
export const staffCancelled = (r: ReservationRecord): string => `LINEで予約が取り消されました。\n\n${summary(r)}`;

export function listMessage(list: ReservationRecord[]): OutgoingMessage {
  if (list.length === 0) return { message: "これからの予約はありません。", quick_reply: [AGAIN] };
  const shown = list.slice(0, 3);
  const rest = list.length - shown.length;
  return {
    message: [`これからの予約です。`, ...shown.map((r) => `\n${summary(r)}`), ...(rest > 0 ? [`\nほかに${rest}件あります。`] : [])].join("\n"),
    buttons: { text: "取り消す場合は、予約を選んでください。", items: shown.map((r) => button(`${when(r)}を取消`, `cancel:${r.id}`)) },
  };
}

export const askCancel = (r: ReservationRecord): OutgoingMessage => ({
  message: `この予約を取り消しますか？\n\n${summary(r)}`,
  buttons: { text: "「取り消す」を押すと、元に戻せません。", items: [button("取り消す", `cancelok:${r.id}`), button("そのままにする", "keep")] },
});
export const CANCELLED: OutgoingMessage = { message: "予約を取り消しました。", quick_reply: [AGAIN] };
export const KEPT: OutgoingMessage = { message: "予約はそのままです。", quick_reply: [LIST] };
export const CANCEL_CLOSED: OutgoingMessage = { message: "この予約は、取り消し済みか、終わった予約です。", quick_reply: [LIST] };
export const CANCEL_LATE: OutgoingMessage = { message: "取り消しの締め切りを過ぎています。お手数ですが、お店に直接ご連絡ください。" };
export const CANCEL_FAILED: OutgoingMessage = { message: "予約を取り消せませんでした。予約は残っています。少し待ってからやり直すか、お店に直接ご連絡ください。", quick_reply: [LIST] };
export const QUIT: OutgoingMessage = { message: "予約をやめました。", quick_reply: [AGAIN] };
export const EXPIRED: OutgoingMessage = { message: "この予約の操作は、終わっているか、期限が切れています。", quick_reply: [AGAIN, LIST] };
export const CLOSED: OutgoingMessage = { message: "ただ今、LINEでの予約の受付を止めています。お店に直接ご連絡ください。" };
export const UNAVAILABLE: OutgoingMessage = { message: "ただ今、予約を受け付けられません。予約は入っていません。少し待ってからやり直すか、お店に直接ご連絡ください。", quick_reply: [AGAIN] };
export const MENU_GONE: OutgoingMessage = { message: "このメニューは、今は選べません。もう一度選び直してください。", quick_reply: [AGAIN] };
export const limitMessage = (max: number): OutgoingMessage => ({ message: `これからの予約は${max}件までです。追加の予約は、お店に直接ご連絡ください。`, quick_reply: [LIST] });

function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}
