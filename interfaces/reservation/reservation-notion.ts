import { createHash } from "node:crypto";
import * as repo from "../../core/db/repositories/reservation-notion.js";
import { ReservationMenu } from "../../core/domain/reservation.js";
import { MENU_COLUMN_TYPES, type NotionMenuConfig, type NotionRecordConfig, RECORD_COLUMN_TYPES } from "../../core/domain/reservation-notion.js";
import type { ReservationContext } from "./reservation-service.js";

/** 予約のNotionへの記録と、メニューの読み込み（specs/line-reservation.md §7）。予約の正しい情報はVAIXIOに置く。 */
export const NOTION_TOOLS = ["notion.source.list", "notion.source.get", "notion.row.query", "notion.row.save"];
const MAX_MENUS = 12;
const BATCH = 10;
/** この回数続けて書けなければ、画面で知らせる */
export const FAILED_TRIES = 3;
const MAX_WAIT_MIN = 6 * 60;

export const notionAvailable = (allowedTools: readonly string[]): boolean => NOTION_TOOLS.every((tool) => allowedTools.includes(tool));

export interface NotionColumn {
  id: string;
  name: string;
  type: string;
  options?: string[];
}
export interface NotionSource {
  id: string;
  name: string;
  columns: NotionColumn[];
}

/** お店の方にそのまま見せられる説明を持つエラー。 */
export class NotionProblem extends Error {}

async function read<T>(ctx: ReservationContext, tool: string, args: unknown, background = false): Promise<T> {
  const result = await ctx.call(tool, args, { background });
  if (result.ok) return result.data as T;
  const { code, hint } = result.error;
  if (code === "AUTH_EXPIRED") throw new NotionProblem("Notionの連携が切れています。「連携サービス」から連携し直してください");
  if (code === "INVALID_INPUT") throw new NotionProblem(hint);
  throw new NotionProblem("Notionから読み込めませんでした。時間をおいて、もう一度お試しください");
}

export const listSources = async (ctx: ReservationContext): Promise<Array<{ id: string; name: string }>> =>
  (await read<{ sources: Array<{ id: string; name: string }> }>(ctx, "notion.source.list", {})).sources;

export const getSource = (ctx: ReservationContext, sourceId: string): Promise<NotionSource> => read(ctx, "notion.source.get", { source_id: sourceId });

/** 選んだ列が表にあり、使える種類かを確かめる。 */
function checkColumns<K extends string>(source: NotionSource, columns: Record<K, string | null>, types: Record<K, readonly string[]>): void {
  const used = (Object.entries(columns) as Array<[K, string | null]>).filter((entry): entry is [K, string] => entry[1] !== null);
  for (const [key, id] of used) {
    const column = source.columns.find((c) => c.id === id);
    if (!column || !types[key].includes(column.type)) throw new NotionProblem("選んだ列が使えません。表を選び直して、列を確かめてください");
  }
  if (new Set(used.map(([, id]) => id)).size < used.length) throw new NotionProblem("同じ列を2つの項目に使うことはできません");
}

export async function checkRecordConfig(ctx: ReservationContext, config: NotionRecordConfig): Promise<NotionRecordConfig> {
  const source = await getSource(ctx, config.sourceId);
  checkColumns(source, config.columns, RECORD_COLUMN_TYPES);
  const { booked, cancelled } = config.statusNames;
  const status = source.columns.find((c) => c.id === config.columns.status);
  // 「ステータス」の列は、Notion側にある選択肢しか書けない
  if (status?.type === "status" && ![booked, cancelled].every((name) => status.options?.includes(name))) {
    throw new NotionProblem("「予約」と「取り消し」の時に入れる状態を、Notionの選択肢から選んでください");
  }
  return { ...config, sourceName: source.name.slice(0, 300) };
}

export async function checkMenuConfig(ctx: ReservationContext, config: NotionMenuConfig): Promise<NotionMenuConfig> {
  const source = await getSource(ctx, config.sourceId);
  checkColumns(source, config.columns, MENU_COLUMN_TYPES);
  return { ...config, sourceName: source.name.slice(0, 300) };
}

type Cell = string | number | boolean | null;

/** メニューを読み込んで入れ替える。読めなければ、最後に読んだメニューのまま続ける。 */
export async function syncMenus(ctx: ReservationContext, config: NotionMenuConfig, background = false): Promise<void> {
  try {
    const { columns } = config;
    const ids = Object.values(columns).filter((id): id is string => id !== null);
    const { rows, has_more } = await read<{ rows: Array<{ id: string; values: Record<string, Cell> }>; has_more: boolean }>(
      ctx,
      "notion.row.query",
      { source_id: config.sourceId, column_ids: ids },
      background,
    );
    const named = rows.filter((row) => String(row.values[columns.name] ?? "").trim() !== "");
    const wrong: string[] = [];
    const menus: ReservationMenu[] = [];
    for (const { id, values } of named) {
      const price = columns.price ? values[columns.price] : null;
      const menu = ReservationMenu.safeParse({
        id: createHash("sha256").update(id).digest("hex").slice(0, 16),
        name: values[columns.name],
        minutes: values[columns.minutes],
        price,
        active: true,
      });
      if (columns.active && values[columns.active] !== true) continue;
      if (menu.success) menus.push(menu.data);
      else wrong.push(String(values[columns.name]).trim().slice(0, 40));
    }
    if (named.length === 0) throw new NotionProblem("Notionの表にメニューがありません。前に読み込んだメニューを使っています");
    if (menus.length === 0 && wrong.length > 0) throw new NotionProblem(`使えるメニューがありません。${WRONG_HINT}`);
    await repo.replaceMenus(ctx.customerId, config.sourceId, menus.slice(0, MAX_MENUS));
    const notes = [
      ...(wrong.length > 0 ? [`読み込めなかったメニュー: ${wrong.slice(0, 5).join("、")}${wrong.length > 5 ? " ほか" : ""}。${WRONG_HINT}`] : []),
      ...(menus.length > MAX_MENUS || has_more ? [`メニューは${MAX_MENUS}個までのため、先に作られたものから使っています`] : []),
    ];
    if (notes.length > 0) await repo.recordMenusError(ctx.customerId, notes.join(" "));
  } catch (err) {
    if (!(err instanceof NotionProblem)) throw err;
    await repo.recordMenusError(ctx.customerId, err.message);
  }
}
const WRONG_HINT = "名前は40文字まで、所要時間は5〜480の整数（分）、料金は0以上の整数にしてください。";

/** Notionの行と見比べるための番号。 */
export const reservationNumber = (id: string): string => `R-${id.replaceAll("-", "").slice(0, 12).toUpperCase()}`;

const jst = (at: Date): string => `${new Date(at.getTime() + 9 * 60 * 60 * 1000).toISOString().slice(0, 19)}+09:00`;

/** まだ書いていない予約と、取り消された予約をNotionに書く。書けなければ間隔を空けてやり直す。 */
export async function recordReservations(ctx: ReservationContext, config: NotionRecordConfig, since: Date, now = new Date()): Promise<void> {
  const { columns, statusNames } = config;
  for (const r of await repo.claimUnrecorded(ctx.customerId, since, BATCH, now)) {
    const number = reservationNumber(r.id);
    const result = await ctx.call(
      "notion.row.save",
      {
        source_id: config.sourceId,
        ...(r.pageId ? { row_id: r.pageId } : {}),
        key_column: columns.number,
        values: [
          { column_id: columns.name, text: r.guestName ?? "" },
          { column_id: columns.date, start: jst(r.startsAt), end: jst(r.endsAt) },
          { column_id: columns.number, text: number },
          ...(columns.menu ? [{ column_id: columns.menu, text: r.menuName }] : []),
          ...(columns.status ? [{ column_id: columns.status, text: r.status === "booked" ? statusNames.booked : statusNames.cancelled }] : []),
        ],
      },
      { background: true },
    );
    if (result.ok) {
      await repo.markRecorded(r.id, r.status, (result.data as { row_id: string }).row_id);
      continue;
    }
    const waitMin = Math.min(2 ** r.tries, MAX_WAIT_MIN);
    await repo.markRecordFailed(r.id, new Date(now.getTime() + waitMin * 60_000));
    // 連携切れや回数の制限なら、残りも同じ結果になる
    if (result.error.code === "AUTH_EXPIRED" || result.error.code === "RATE_LIMITED") return;
  }
}
