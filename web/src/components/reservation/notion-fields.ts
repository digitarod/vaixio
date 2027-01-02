import type { NotionColumn } from "../../api/reservation-notion";

/** Notionの列を選ぶ項目。types は、その項目に使えるNotionの列の種類。 */
export interface NotionField {
  key: string;
  label: string;
  types: string[];
  /** Notionの画面での、列の種類の呼び方 */
  typeLabel: string;
  required: boolean;
  /** 列の名前から、当てはまる列を先に選んでおく */
  guess: RegExp;
  /** 名前が合わなくても、その種類の最初の列を選ぶ */
  fallback?: boolean;
}

export const RECORD_FIELDS: NotionField[] = [
  { key: "name", label: "お名前", types: ["title", "rich_text"], typeLabel: "タイトルかテキスト", required: true, guess: /名前|氏名|お客|顧客|name/i, fallback: true },
  { key: "date", label: "予約の日時", types: ["date"], typeLabel: "日付", required: true, guess: /日時|日付|予約日|date/i, fallback: true },
  { key: "number", label: "予約番号", types: ["rich_text", "title"], typeLabel: "テキスト", required: true, guess: /番号|number/i },
  { key: "menu", label: "メニュー", types: ["rich_text", "title", "select"], typeLabel: "テキストかセレクト", required: false, guess: /メニュー|施術|コース|menu/i },
  { key: "status", label: "状態（予約・取り消し）", types: ["select", "status", "rich_text"], typeLabel: "セレクトかステータス", required: false, guess: /状態|ステータス|状況|status/i },
];

export const MENU_FIELDS: NotionField[] = [
  { key: "name", label: "メニューの名前", types: ["title", "rich_text"], typeLabel: "タイトルかテキスト", required: true, guess: /名前|メニュー|コース|name/i, fallback: true },
  { key: "minutes", label: "所要時間（分）", types: ["number"], typeLabel: "数値", required: true, guess: /時間|分|minutes/i },
  { key: "price", label: "料金（円）", types: ["number"], typeLabel: "数値", required: false, guess: /料金|価格|金額|円|price/i },
  { key: "active", label: "受付中かどうか", types: ["checkbox"], typeLabel: "チェックボックス", required: false, guess: /受付|公開|有効|active/i },
];

/** 表を選んだ時に、はじめから選んでおく列。同じ列を2回は選ばない。 */
export function guessColumns(fields: NotionField[], columns: NotionColumn[]): Record<string, string | null> {
  const used = new Set<string>();
  const result: Record<string, string | null> = {};
  for (const field of fields) {
    const usable = columns.filter((c) => field.types.includes(c.type) && !used.has(c.id));
    const column = usable.find((c) => field.guess.test(c.name)) ?? (field.fallback ? usable.find((c) => c.type === field.types[0]) : undefined);
    if (column) used.add(column.id);
    result[field.key] = column?.id ?? null;
  }
  return result;
}

/** 保存できない理由。問題なければ undefined。 */
export function columnsProblem(fields: NotionField[], selected: Record<string, string | null>): string | undefined {
  const missing = fields.find((f) => f.required && !selected[f.key]);
  if (missing) return `「${missing.label}」の列を選んでください。無い場合は、Notionの表に「${missing.typeLabel}」の列を足してから、表を選び直してください`;
  const ids = Object.values(selected).filter((id) => id !== null);
  return new Set(ids).size < ids.length ? "同じ列を2つの項目に使うことはできません" : undefined;
}
