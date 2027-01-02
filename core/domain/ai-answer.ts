import { z } from "zod";

/** LINEの質問にAIが答える機能の設定の形（specs/line-ai-answer.md）。 */
/** AIに渡す資料の、すべて合わせた文字数 */
export const MAX_KNOWLEDGE_CHARS = 30_000;
export const MAX_QA = 50;
/** 画面に直接書くものとは別に登録できる、スプレッドシートとNotionの表の数 */
export const MAX_ANSWER_SOURCES = 2;
export const MAX_QUESTION_CHARS = 500;

export const QaItem = z.object({ question: z.string().trim().min(1).max(200), answer: z.string().trim().min(1).max(1000) });
export type QaItem = z.infer<typeof QaItem>;

export const AnswerTone = z.enum(["polite", "friendly"]);
export type AnswerTone = z.infer<typeof AnswerTone>;

export const AnswerOptions = z.object({ tone: AnswerTone, notifyStaff: z.boolean(), qa: z.array(QaItem).max(MAX_QA) });
export type AnswerOptions = z.infer<typeof AnswerOptions>;
export const DEFAULT_ANSWER_OPTIONS: AnswerOptions = { tone: "polite", notifyStaff: true, qa: [] };

/** 読み込む先。Notionの列は、名前を変えても使えるようにIDで覚える。 */
export const AnswerSourceConfig = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("sheet"), url: z.string().trim().min(1).max(500) }),
  z.object({
    kind: z.literal("notion"),
    sourceId: z.string().regex(/^[0-9a-f-]{32,36}$/i),
    columnIds: z.array(z.string().min(1).max(200)).min(1).max(10),
  }),
]);
export type AnswerSourceConfig = z.infer<typeof AnswerSourceConfig>;

export const AnswerTurn = z.object({ question: z.string(), answer: z.string() });
export type AnswerTurn = z.infer<typeof AnswerTurn>;

/**
 * 見分けた結果。answer: 資料で答えられる / unknown: 資料に無い / booking: 予約したい /
 * needs_staff: 人の対応が要る / not_question: 返事の要らない文章
 */
export const AnswerKind = z.enum(["answer", "unknown", "booking", "needs_staff", "not_question"]);
export type AnswerKind = z.infer<typeof AnswerKind>;
export const AnswerResult = z.object({ kind: AnswerKind, answer: z.string() });
export type AnswerResult = z.infer<typeof AnswerResult>;
