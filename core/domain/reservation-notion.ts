import { z } from "zod";

/** LINE予約とNotionの表の対応（specs/line-reservation.md §7）。列は、名前を変えても使えるようにIDで覚える。 */
const SourceId = z.string().regex(/^[0-9a-f-]{32,36}$/i);
const ColumnId = z.string().min(1).max(200);
const OptionName = z.string().trim().min(1).max(100).regex(/^[^,]+$/);

export const NotionRecordConfig = z.object({
  sourceId: SourceId,
  sourceName: z.string().max(300),
  columns: z.object({
    name: ColumnId,
    date: ColumnId,
    /** 予約番号。同じ予約を二重に書かないために使う */
    number: ColumnId,
    menu: ColumnId.nullable(),
    status: ColumnId.nullable(),
  }),
  statusNames: z.object({ booked: OptionName, cancelled: OptionName }),
});
export type NotionRecordConfig = z.infer<typeof NotionRecordConfig>;

export const NotionMenuConfig = z.object({
  sourceId: SourceId,
  sourceName: z.string().max(300),
  columns: z.object({ name: ColumnId, minutes: ColumnId, price: ColumnId.nullable(), active: ColumnId.nullable() }),
});
export type NotionMenuConfig = z.infer<typeof NotionMenuConfig>;

/** それぞれの列に使えるNotionの種類。 */
export const RECORD_COLUMN_TYPES: Record<keyof NotionRecordConfig["columns"], readonly string[]> = {
  name: ["title", "rich_text"],
  date: ["date"],
  number: ["rich_text", "title"],
  menu: ["rich_text", "title", "select"],
  status: ["select", "status", "rich_text"],
};
export const MENU_COLUMN_TYPES: Record<keyof NotionMenuConfig["columns"], readonly string[]> = {
  name: ["title", "rich_text"],
  minutes: ["number"],
  price: ["number"],
  active: ["checkbox"],
};
