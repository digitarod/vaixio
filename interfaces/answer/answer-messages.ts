import type { AnswerResult } from "../../core/domain/ai-answer.js";
import type { OutgoingMessage } from "../reviews/review-messages.js";

/** 自動応答でお客様とスタッフに送る文面（specs/line-ai-answer.md）。 */
const ASK_STAFF = "vaixio:qa:staff";
const STAFF_BUTTON = { label: "スタッフに聞く", postback_data: ASK_STAFF };

export const isAnswerPostback = (data: string): boolean => data === ASK_STAFF;
/** スタッフが動作を確かめる時の「質問 駐車場は？」から、質問だけを取り出す。 */
export const staffQuestion = (text: string): string | undefined => /^質問[\s\u3000]+(\S[\s\S]*)$/.exec(text.trim())?.[1];

/** やり取りの最初だけ、AIの返事であることを伝える。 */
function withNotice(message: string, first: boolean): string {
  if (!first) return message;
  const privacy = new URL("/privacy", process.env.VAIXIO_PUBLIC_BASE_URL || "https://vaixio.digitarod.com").toString();
  return `${message}\n\n※AIによる自動の返事です。\n個人情報の扱い：${privacy}`;
}

export const answerMessage = (answer: string, first: boolean): OutgoingMessage => ({ message: withNotice(answer, first), quick_reply: [STAFF_BUTTON] });
export const bookingMessage = (first: boolean): OutgoingMessage => ({
  message: withNotice("ご予約は、下の「予約する」からどうぞ。空いている日時をボタンで選べます。", first),
  quick_reply: [{ label: "予約する", text: "予約" }, STAFF_BUTTON],
});
export const handoffMessage = (first: boolean): OutgoingMessage => ({ message: withNotice("確認しますので、お店からの返事をお待ちください。", first) });
export const ALREADY_ASKED: OutgoingMessage = { message: "お店に伝えています。返事をお待ちください。" };
export const STOPPED: OutgoingMessage = { message: "ただ今、自動の返事を止めています。ご質問は、このトークにそのままお送りください。" };

export const staffHandoff = (question: string): string =>
  [
    "お客様から、スタッフの返事が必要な質問が届きました。",
    "",
    `「${question}」`,
    "",
    "LINE公式アカウントのチャットから返事をお願いします。この方への自動の返事は、12時間お休みします。",
  ].join("\n");
export const staffLimit = "AIの自動応答が、回数の上限になりました。お客様の質問には、LINE公式アカウントのチャットから返事をお願いします。";
export const staffDown = "AIの自動応答が続けて失敗したため、しばらく止めています。お客様の質問には、LINE公式アカウントのチャットから返事をお願いします。";
export const staffSourceStale = (name: string, reason: string): string => `自動応答の資料「${name}」を、1日以上読み込めていません。前に読み込んだ内容で答えています。\n\n理由：${reason}`;

const KIND_TEXT: Record<AnswerResult["kind"], string> = {
  answer: "資料で答えられる質問",
  unknown: "資料に答えが無い質問（スタッフに引き継ぎます）",
  booking: "予約の依頼",
  needs_staff: "スタッフの対応が必要な内容（スタッフに引き継ぎます）",
  not_question: "返事の要らない文章（何も返しません）",
};

/** 試した時に、お客様に届く文章を組み立てる。返さない時は null。 */
export function outgoing(result: AnswerResult, reservation: boolean, first: boolean): OutgoingMessage | null {
  if (result.kind === "not_question") return null;
  if (result.kind === "booking" && reservation) return bookingMessage(first);
  return result.answer ? answerMessage(result.answer, first) : handoffMessage(first);
}
export const kindText = (result: AnswerResult): string => KIND_TEXT[result.kind];
export const staffPreview = (result: AnswerResult, message: OutgoingMessage | null): string => `【確認用】${kindText(result)}\n\n${message?.message ?? "（返事なし）"}`;
