import { z } from "zod";
import { inputError } from "./client.js";

/** Notionの列の形と、値の読み書き。 */
const RichText = z.array(z.object({ plain_text: z.string() }));
const Options = z.object({ options: z.array(z.object({ name: z.string() })) });

export const SourceResponse = z.object({
  id: z.string(),
  title: RichText.default([]),
  properties: z.record(z.string(), z.object({ id: z.string(), type: z.string() }).passthrough()),
});

export interface Column {
  id: string;
  name: string;
  type: string;
  /** select と status の選択肢 */
  options?: string[];
}

export interface CellInput {
  column_id: string;
  text?: string;
  start?: string;
  end?: string;
}

export const plainText = (title: z.infer<typeof RichText>): string => title.map((t) => t.plain_text).join("");

export function toColumns(source: z.infer<typeof SourceResponse>): Column[] {
  return Object.entries(source.properties).map(([name, property]) => {
    const choices = Options.safeParse(property[property.type]);
    return { id: property.id, name, type: property.type, ...(choices.success ? { options: choices.data.options.map((o) => o.name) } : {}) };
  });
}

export function pickColumn(columns: Column[], id: string): Column {
  const column = columns.find((c) => c.id === id);
  if (!column) throw inputError("column not found", "Notionの表から列が消えています。VAIXIOの「LINE予約」の画面で、列を選び直してください");
  return column;
}

/** 列の種類に合わせて、Notionに送る形にする。 */
export function toPropertyValue(column: Column, cell: CellInput): unknown {
  const text = cell.text ?? "";
  switch (column.type) {
    case "title":
    case "rich_text":
      return { [column.type]: [{ type: "text", text: { content: text } }] };
    case "select":
      // 選択肢の名前に「,」は使えない
      return { select: { name: text.replaceAll(",", "、").slice(0, 100) } };
    case "status":
      return { status: { name: text } };
    case "date":
      return { date: { start: cell.start, end: cell.end } };
    default:
      throw inputError(`unsupported column type: ${column.type}`, "Notionの列の種類が変わっています。VAIXIOの「LINE予約」の画面で、列を選び直してください");
  }
}

const Cell = z.discriminatedUnion("type", [
  z.object({ type: z.literal("title"), title: RichText }),
  z.object({ type: z.literal("rich_text"), rich_text: RichText }),
  z.object({ type: z.literal("number"), number: z.number().nullable() }),
  z.object({ type: z.literal("checkbox"), checkbox: z.boolean() }),
]);

/** 読めない種類の値は null にする。 */
export function fromPropertyValue(value: unknown): string | number | boolean | null {
  const cell = Cell.safeParse(value);
  if (!cell.success) return null;
  switch (cell.data.type) {
    case "title":
      return plainText(cell.data.title);
    case "rich_text":
      return plainText(cell.data.rich_text);
    case "number":
      return cell.data.number;
    case "checkbox":
      return cell.data.checkbox;
  }
}
