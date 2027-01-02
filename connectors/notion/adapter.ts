import { z } from "zod";
import type { ToolInvocationResult } from "../../core/domain/schemas.js";
import type { Connector, ConnectorContext, HealthStatus } from "../../core/ports/connector.js";
import { inputError, type NotionCall, notionClient, notionError } from "./client.js";
import { type CellInput, type Column, fromPropertyValue, pickColumn, plainText, SourceResponse, toColumns, toPropertyValue } from "./columns.js";

/**
 * Notion（specs/line-reservation.md §7）。お店が許可画面で選んだ表だけを扱う。
 * 列はIDで受け取り、呼び出しの都度、今の名前と種類を調べてから読み書きする（名前を変えられても動くように）。
 */
const MAX_LIST_PAGES = 5;
const PAGE_SIZE = 100;

const SourceArgs = z.object({ source_id: z.string() });
const QueryArgs = SourceArgs.extend({ column_ids: z.array(z.string()).min(1) });
const SaveArgs = SourceArgs.extend({
  row_id: z.string().optional(),
  key_column: z.string(),
  values: z.array(z.object({ column_id: z.string(), text: z.string().optional(), start: z.string().optional(), end: z.string().optional() })).min(1),
});

const SearchResponse = z.object({
  results: z.array(z.object({ id: z.string(), title: z.array(z.object({ plain_text: z.string() })).default([]), in_trash: z.boolean().default(false) })),
  next_cursor: z.string().nullable(),
});
const QueryResponse = z.object({ results: z.array(z.object({ id: z.string(), properties: z.record(z.string(), z.unknown()).default({}) })), has_more: z.boolean().default(false) });
const Page = z.object({ id: z.string() });

const adapter: Connector = {
  async invoke(toolName: string, args: unknown, ctx: ConnectorContext): Promise<ToolInvocationResult> {
    const call = notionClient(ctx.customer);
    switch (toolName) {
      case "notion.source.list":
        return { ok: true, data: { sources: await listSources(call) } };
      case "notion.source.get":
        return { ok: true, data: await getSource(call, SourceArgs.parse(args).source_id) };
      case "notion.row.query":
        return queryRows(call, QueryArgs.parse(args));
      case "notion.row.save":
        return saveRow(call, SaveArgs.parse(args), ctx.dryRun);
      default:
        return {
          ok: false,
          error: { code: "NOT_ALLOWED", message: `unknown tool: ${toolName}`, retriable: false, hint: "manifest.json の tools 一覧を確認してください" },
        };
    }
  },

  async healthCheck(): Promise<HealthStatus> {
    // トークンはお店ごとのため、アダプタを読み込めていることだけを示す
    return { platform: "notion", healthy: true };
  },
};

async function json<T extends z.ZodTypeAny>(schema: T, res: Response): Promise<z.output<T>> {
  if (!res.ok) throw await notionError(res);
  return schema.parse(await res.json());
}

async function listSources(call: NotionCall): Promise<Array<{ id: string; name: string }>> {
  const sources: Array<{ id: string; name: string }> = [];
  let cursor: string | null = null;
  for (let page = 0; page < MAX_LIST_PAGES; page++) {
    const body = { filter: { property: "object", value: "data_source" }, page_size: PAGE_SIZE, ...(cursor ? { start_cursor: cursor } : {}) };
    const found: z.output<typeof SearchResponse> = await json(SearchResponse, await call("POST", "/search", body));
    sources.push(...found.results.filter((s) => !s.in_trash).map((s) => ({ id: s.id, name: plainText(s.title) || "（名前のない表）" })));
    cursor = found.next_cursor;
    if (!cursor) break;
  }
  return sources;
}

async function getSource(call: NotionCall, id: string): Promise<{ id: string; name: string; columns: Column[] }> {
  const source = await json(SourceResponse, await call("GET", `/data_sources/${id}`));
  return { id: source.id, name: plainText(source.title) || "（名前のない表）", columns: toColumns(source) };
}

/** 作られた順に、先頭の100行まで読む。 */
async function queryRows(call: NotionCall, args: z.infer<typeof QueryArgs>): Promise<ToolInvocationResult> {
  const { columns } = await getSource(call, args.source_id);
  const wanted = args.column_ids.map((id) => pickColumn(columns, id));
  // 指定しないと、タイトル以外の列は返らない
  const query = new URLSearchParams(wanted.map((c): [string, string] => ["filter_properties", c.name]));
  const body = { page_size: PAGE_SIZE, sorts: [{ timestamp: "created_time", direction: "ascending" }] };
  const found = await json(QueryResponse, await call("POST", `/data_sources/${args.source_id}/query?${query}`, body));
  const rows = found.results.map((row) => ({
    id: row.id,
    values: Object.fromEntries(wanted.map((c) => [c.id, fromPropertyValue(row.properties[c.name])])),
  }));
  return { ok: true, data: { rows, has_more: found.has_more } };
}

async function saveRow(call: NotionCall, args: z.infer<typeof SaveArgs>, dryRun: boolean): Promise<ToolInvocationResult> {
  if (dryRun) return { ok: true, data: { dry_run: true, would_save: { source_id: args.source_id, columns: args.values.map((v) => v.column_id) } } };
  const { columns } = await getSource(call, args.source_id);
  const properties = Object.fromEntries(
    args.values.map((cell: CellInput) => {
      const column = pickColumn(columns, cell.column_id);
      return [column.name, toPropertyValue(column, cell)];
    }),
  );
  const rowId = args.row_id ?? (await findRow(call, args, pickColumn(columns, args.key_column)));
  if (!rowId) {
    const created = await json(Page, await call("POST", "/pages", { parent: { type: "data_source_id", data_source_id: args.source_id }, properties }));
    return { ok: true, data: { row_id: created.id } };
  }
  const updated = await call("PATCH", `/pages/${rowId}`, { properties });
  if (!updated.ok && (await isRemoved(call, rowId, updated.status))) return { ok: true, data: { row_id: rowId, removed: true } };
  return { ok: true, data: { row_id: (await json(Page, updated)).id } };
}

/** 応答だけ届かなかった前回の行を見つけ、二重に書かない。 */
async function findRow(call: NotionCall, args: z.infer<typeof SaveArgs>, key: Column): Promise<string | undefined> {
  const text = args.values.find((v) => v.column_id === key.id)?.text;
  if (!text || (key.type !== "title" && key.type !== "rich_text")) throw inputError("key column must be text", "予約番号の列には、テキストの列を選んでください");
  const body = { page_size: 1, filter: { property: key.name, [key.type]: { equals: text } } };
  const found = await json(QueryResponse, await call("POST", `/data_sources/${args.source_id}/query`, body));
  return found.results[0]?.id;
}

/** お店が行を消していたら、作り直さない。 */
async function isRemoved(call: NotionCall, rowId: string, status: number): Promise<boolean> {
  if (status !== 400 && status !== 404) return false;
  const res = await call("GET", `/pages/${rowId}`);
  if (res.status === 404) return true;
  return res.ok && z.object({ in_trash: z.boolean() }).safeParse(await res.json()).data?.in_trash === true;
}

export default adapter;
