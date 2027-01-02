import * as repo from "../../core/db/repositories/ai-answer.js";
import { type AnswerOptions, type AnswerSourceConfig, MAX_KNOWLEDGE_CHARS, type QaItem } from "../../core/domain/ai-answer.js";
import { getSource, NotionProblem } from "../reservation/reservation-notion.js";
import type { ReservationContext } from "../reservation/reservation-service.js";

/** 自動応答の資料を読み、AIに渡す文章にする（specs/line-ai-answer.md §2）。 */
/** 文字として読めるNotionの列の種類 */
export const READABLE_COLUMNS = ["title", "rich_text", "number", "checkbox"];

/** お店の方にそのまま見せられる説明を持つエラー。 */
export class SourceProblem extends Error {}

type Cell = string | number | boolean | null;

/** 1行目を見出しとして、1行ずつ「見出し: 値 / 見出し: 値」にする。 */
function renderRows(headings: string[], rows: Cell[][]): string {
  const text = (cell: Cell | undefined): string => (typeof cell === "boolean" ? (cell ? "はい" : "いいえ") : String(cell ?? "").replace(/\s+/g, " ").trim());
  return rows
    .map((row) => row.map((cell, i) => (text(cell) ? `${headings[i]?.trim() ? `${headings[i].trim()}: ` : ""}${text(cell)}` : "")).filter(Boolean).join(" / "))
    .filter(Boolean)
    .map((line) => `- ${line}`)
    .join("\n");
}

const renderQa = (qa: QaItem[]): string => renderRows(["質問", "答え"], qa.map((item) => [item.question, item.answer]));

/** AIに渡す資料の全文。 */
export function knowledgeOf(options: Pick<AnswerOptions, "qa">, sources: Array<{ name: string; content: string }>): string {
  return [renderQa(options.qa), ...sources.map((s) => `【${s.name}】\n${s.content}`)].filter(Boolean).join("\n\n");
}

export function requireSize(knowledge: string): void {
  if (knowledge.length <= MAX_KNOWLEDGE_CHARS) return;
  throw new SourceProblem(
    `資料が合わせて${knowledge.length.toLocaleString("ja-JP")}文字あります。${MAX_KNOWLEDGE_CHARS.toLocaleString("ja-JP")}文字までに減らしてください`,
  );
}

export async function readSource(ctx: ReservationContext, config: AnswerSourceConfig): Promise<{ name: string; content: string }> {
  const source = config.kind === "sheet" ? await readSheet(ctx, config.url) : await readNotion(ctx, config.sourceId, config.columnIds);
  if (!source.content) throw new SourceProblem("読み込める内容がありません。1行目に見出し、2行目から内容を書いてください");
  return { name: source.name.slice(0, 200), content: source.content };
}

async function call<T>(ctx: ReservationContext, tool: string, args: unknown, failed: string): Promise<T> {
  // 貼り間違いなどの失敗で、ほかのお店の読み込みまで止めないように background で呼ぶ
  const result = await ctx.call(tool, args, { background: true });
  if (result.ok) return result.data as T;
  throw new SourceProblem(result.error.code === "INVALID_INPUT" ? result.error.hint : failed);
}

async function readSheet(ctx: ReservationContext, url: string): Promise<{ name: string; content: string }> {
  const { name, rows } = await call<{ name: string; rows: string[][] }>(
    ctx,
    "google_sheets.sheet.read",
    { url },
    "スプレッドシートを読み込めませんでした。時間をおいて、もう一度お試しください",
  );
  return { name, content: renderRows(rows[0] ?? [], rows.slice(1)) };
}

async function readNotion(ctx: ReservationContext, sourceId: string, columnIds: string[]): Promise<{ name: string; content: string }> {
  try {
    const source = await getSource(ctx, sourceId);
    const columns = columnIds.map((id) => source.columns.find((c) => c.id === id));
    if (columns.some((c) => !c || !READABLE_COLUMNS.includes(c.type))) throw new SourceProblem("選んだ列が使えません。表を選び直して、列を確かめてください");
    const { rows, has_more } = await call<{ rows: Array<{ values: Record<string, Cell> }>; has_more: boolean }>(
      ctx,
      "notion.row.query",
      { source_id: sourceId, column_ids: columnIds },
      "Notionから読み込めませんでした。連携が切れていないか「連携サービス」で確かめて、もう一度お試しください",
    );
    if (has_more) throw new SourceProblem("Notionの表は100行までです。質問への答えに使う内容だけの表を用意してください");
    return { name: source.name, content: renderRows(columns.map((c) => c!.name), rows.map((row) => columnIds.map((id) => row.values[id] ?? null))) };
  } catch (err) {
    if (err instanceof NotionProblem) throw new SourceProblem(err.message);
    throw err;
  }
}

/** 読み直す。読めない時と、上限を超える時は、最後に読めた内容のまま理由を残す。 */
export async function syncSources(ctx: ReservationContext, now = new Date()): Promise<void> {
  const qa = (await repo.findAnswerSettings(ctx.customerId))?.options.qa ?? [];
  for (const source of await repo.listAnswerSources(ctx.customerId)) {
    try {
      const next = await readSource(ctx, source.config);
      const others = (await repo.listAnswerSources(ctx.customerId)).filter((s) => s.id !== source.id);
      requireSize(knowledgeOf({ qa }, [...others, next]));
      await repo.saveSourceContent(source.id, next.name, next.content, now);
    } catch (err) {
      if (!(err instanceof SourceProblem)) throw err;
      await repo.recordSourceError(source.id, err.message);
    }
  }
}
