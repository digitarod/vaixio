import * as repo from "../../core/db/repositories/ai-answer.js";
import { consumeDaily, countMonth } from "../../core/db/repositories/ai-usage.js";
import type { AnswerOptions, AnswerTurn } from "../../core/domain/ai-answer.js";
import { AnswerResult } from "../../core/domain/ai-answer.js";
import { dayOf } from "../../core/domain/reservation.js";
import type { ReservationContext } from "../reservation/reservation-service.js";
import { knowledgeOf } from "./answer-sources.js";

/** 質問をAIに渡して、答えを受け取る（specs/line-ai-answer.md §3・§8）。 */
export const ANSWER_TOOLS = ["ai_writer.answer.suggest", "google_sheets.sheet.read"];
const LINE_TOOLS = ["line.message.reply", "line.message.send"];
export const USAGE = "answer";
export const MAX_PER_DAY = 100;
export const MAX_PER_MONTH = 1000;

export const answerAvailable = (allowedTools: readonly string[]): boolean => [...ANSWER_TOOLS, ...LINE_TOOLS].every((tool) => allowedTools.includes(tool));

/** limited: お店の上限 / failed: AIが答えられる状態にない */
export type AskResult = { status: "ok"; result: AnswerResult } | { status: "limited" } | { status: "failed" };

const WEEKDAYS = "日月火水木金土";
/** AIに「今日」「明日」を考えさせるための、日本時間の日時と曜日。 */
export function nowText(now: Date): string {
  const jst = new Date(now.getTime() + 9 * 60 * 60 * 1000);
  return `${jst.toISOString().slice(0, 16).replace("T", " ")}（${WEEKDAYS[jst.getUTCDay()]}曜日）`;
}

export async function ask(
  ctx: ReservationContext,
  input: { question: string; history: AnswerTurn[]; options: AnswerOptions; shopName: string | null; now: Date },
): Promise<AskResult> {
  const { question, history, options, shopName, now } = input;
  const day = dayOf(now);
  const knowledge = knowledgeOf(options, await repo.listAnswerSources(ctx.customerId));
  if (!knowledge) return { status: "ok", result: { kind: "unknown", answer: "" } };
  if ((await countMonth(ctx.customerId, day.slice(0, 7), USAGE)) >= MAX_PER_MONTH) return { status: "limited" };
  if (!(await consumeDaily(ctx.customerId, day, USAGE, MAX_PER_DAY))) return { status: "limited" };
  // 質問ごとの呼び出しで実行履歴を埋めず、失敗でほかのお店や口コミ返信のAIを止めないように background で呼ぶ
  const called = await ctx.call(
    "ai_writer.answer.suggest",
    { question, knowledge, history, tone: options.tone, now: nowText(now), ...(shopName ? { shop_name: shopName.slice(0, 200) } : {}) },
    { background: true },
  );
  const result = called.ok ? AnswerResult.safeParse(called.data).data : undefined;
  return result ? { status: "ok", result } : { status: "failed" };
}
