import type { ReviewRecord } from "../../core/db/repositories/google-reviews.js";
import { ERROR_LABELS, type QuickReply } from "../webhooks/line-messages.js";

/** 口コミの返信でスタッフに送る文面とボタン（specs/review-reply.md）。やり取りの進め方は review-flow.ts。 */
export interface OutgoingMessage {
  message: string;
  buttons?: { text: string; items: QuickReply[] };
  quick_reply?: QuickReply[];
}

export type ReviewAction = "send" | "revise" | "write" | "skip";

/** Googleの返信の上限 */
const REPLY_MAX_BYTES = 4096;
const COMMENT_SHOWN_MAX = 1500;

const data = (action: ReviewAction, r: ReviewRecord) => `vaixio:rv:${action}:${r.id}:${r.draftRev}`;

export function parseReviewPostback(value: string): { action: ReviewAction; id: string; rev: number } | undefined {
  const match = /^vaixio:rv:(send|revise|write|skip):([0-9a-f-]{36}):(\d{1,9})$/.exec(value);
  return match ? { action: match[1] as ReviewAction, id: match[2], rev: Number(match[3]) } : undefined;
}

export const isReviewKeyword = (text: string): boolean => /^(口コミ|クチコミ|くちコミ|くちこみ)$/.test(text.trim());
export const isCancel = (text: string): boolean => text.trim() === "やめる";

/** 口コミ・返信の案・ボタン。ai が false なら、AIのボタンを出さない。 */
export function reviewMessage(heading: string, review: ReviewRecord, ai: boolean): OutgoingMessage {
  const stars = "★".repeat(review.rating) + "☆".repeat(5 - review.rating);
  const comment = review.comment ? `「${truncate(review.comment, COMMENT_SHOWN_MAX)}」` : "（コメントはありません）";
  const lines = [heading, "", `${stars} ${review.reviewerName ? `${review.reviewerName}さん` : "お名前なし"}`, comment];
  const write = { label: "自分で書く", postback_data: data("write", review) };
  const skip = { label: "返信しない", postback_data: data("skip", review) };
  if (!review.draft) return { message: lines.join("\n"), buttons: { text: "この口コミに返信しますか？", items: [write, skip] } };

  lines.push("", "■ 返信の案", review.draft);
  const items = [{ label: "この内容で返信", postback_data: data("send", review) }];
  if (ai) items.push({ label: "AIに直してもらう", postback_data: data("revise", review) });
  return {
    message: lines.join("\n"),
    buttons: { text: "「この内容で返信」を押すと、Googleに公開されます。", items: [...items, write, skip] },
  };
}

const CANCEL: QuickReply = { label: "やめる", text: "やめる" };
const MORE: QuickReply[] = [{ label: "ほかの口コミを見る", text: "口コミ" }];

export const ASK_WRITE: OutgoingMessage = {
  message: "返信の文章を、このトークに送ってください。\n公開する前に、もう一度確認します。",
  quick_reply: [CANCEL],
};
export const ASK_REVISE: OutgoingMessage = {
  message: "どう直しますか？\n例：「もっと短く」「待ち時間のお詫びを入れて」",
  quick_reply: [...["もっと短く", "もっとていねいに", "別の案にして"].map((label) => ({ label, text: label })), CANCEL],
};
export const INPUT_CANCELLED: OutgoingMessage = { message: "返信をやめました。口コミはそのまま残っています。", quick_reply: MORE };
export const REPLIED: OutgoingMessage = {
  message: "返信しました。\nGoogleに表示されるまで、少し時間がかかることがあります。",
  quick_reply: MORE,
};
export const SKIPPED: OutgoingMessage = { message: "この口コミには返信しません。", quick_reply: MORE };
export const ALREADY_ON_GOOGLE: OutgoingMessage = { message: "この口コミには、Googleですでに返信があります。上書きしないよう、今回の返信は送っていません。", quick_reply: MORE };
export const NOT_ON_GOOGLE: OutgoingMessage = { message: "この口コミは、最近の口コミの中に見つかりませんでした。消された可能性があります。返信は送っていません。", quick_reply: MORE };
export const NONE_LEFT: OutgoingMessage = { message: "返信していない口コミはありません（最近の50件を確認しました）。" };
export const NO_LOCATION: OutgoingMessage = { message: "Googleの店舗がまだ選ばれていません。VAIXIOの「LINE設定」の「投稿先」で、店舗を選んでください。" };

export function closedMessage(review: ReviewRecord | undefined): OutgoingMessage {
  if (review?.status === "replied") return { message: "この口コミには返信済みです。", quick_reply: MORE };
  if (review?.status === "replying") return { message: "この口コミには、今返信しています。" };
  if (review?.status === "skipped") return { message: "この口コミは「返信しない」を選んであります。", quick_reply: MORE };
  return { message: "この口コミの操作は期限が切れました。「口コミ」と送ると、もう一度表示します。", quick_reply: MORE };
}

export function aiFailedMessage(reason: "limit" | "failed"): string {
  return reason === "limit" ? "AIの回数の上限になりました。「自分で書く」で返信できます。" : "AIが案を作れませんでした。少し待ってやり直すか、「自分で書く」で返信してください。";
}

export function failedMessage(prefix: string, code: string): string {
  return `${prefix}（${ERROR_LABELS[code] ?? ERROR_LABELS.UNKNOWN}）`;
}

/** Googleに送れない文章の理由。問題なければ undefined。 */
export function replyProblem(text: string): string | undefined {
  if (text === "") return "文章が空です。返信の文章を送ってください。";
  if (Buffer.byteLength(text, "utf8") <= REPLY_MAX_BYTES) return undefined;
  return `返信が長すぎます（${[...text].length}文字）。日本語で1300文字くらいまでに短くして、送り直してください。`;
}

function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}
