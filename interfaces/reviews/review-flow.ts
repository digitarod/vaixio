import * as repo from "../../core/db/repositories/google-reviews.js";
import { findLineSettings } from "../../core/db/repositories/line-settings.js";
import { loadCustomerConfig } from "../../core/registry/customer-config.js";
import type { Router } from "../../core/router/index.js";
import { generateTraceId } from "../../core/telemetry/trace.js";
import type { InboundEvent } from "../webhooks/line-events.js";
import * as msg from "./review-messages.js";
import { aiConfigured, contentOf, fetchReviews, REVIEW_REPLY_TOOL, type ReviewContext, reviewsAvailable, suggestDraft } from "./review-service.js";

/** スタッフとの口コミの返信のやり取り（specs/review-reply.md §3）。公開するのは [この内容で返信] を押した時だけ。 */
const INPUT_TTL_MS = 60 * 60 * 1000;

interface Flow extends ReviewContext {
  userId: string;
  reply(message: msg.OutgoingMessage): Promise<void>;
}

/** 口コミのやり取りとして扱ったら true。false なら、写真の投稿の流れに渡す。 */
export async function handleReviewEvent(router: Router, customer: string, customerId: string, event: InboundEvent): Promise<boolean> {
  if (event.kind === "image" || event.kind === "video") {
    // 写真を送ったら、次の文章は投稿文として扱う
    await repo.setReviewInput(customerId, event.userId, null);
    return false;
  }
  const action = event.kind === "postback" ? msg.parseReviewPostback(event.data) : undefined;
  const input = event.kind === "text" ? await repo.findReviewInput(customerId, event.userId) : undefined;
  const keyword = event.kind === "text" && !input && msg.isReviewKeyword(event.text);
  if (!action && !input && !keyword) return false;

  const config = await loadCustomerConfig(customer);
  if (!config || !reviewsAvailable(config.allowed_tools)) return false;

  const traceId = generateTraceId();
  const callTool: ReviewContext["callTool"] = (toolName, args, options) =>
    router.handleToolCall({ toolName, args, customer, traceId, forceDryRun: false, background: options?.background });
  const reply: Flow["reply"] = async (message) => {
    // AIを待つ間に返信用トークンが切れることがあるため、届かなければpushで送る
    const args = { ...message };
    if (event.replyToken && (await callTool("line.message.reply", { reply_token: event.replyToken, ...args })).ok) return;
    await callTool("line.message.send", { to: event.userId, ...args });
  };
  const location = (await findLineSettings(customer))?.googleLocation;
  if (!location) {
    await reply(msg.NO_LOCATION);
    return true;
  }
  const flow: Flow = { customerId, shopName: config.display_name ?? null, location, callTool, userId: event.userId, reply };
  if (action) await handleAction(flow, action);
  else if (input && event.kind === "text") await handleInput(flow, input, event.text.trim());
  else await showNext(flow);
  return true;
}

async function handleAction(flow: Flow, { action, id, rev }: NonNullable<ReturnType<typeof msg.parseReviewPostback>>): Promise<void> {
  const review = await repo.getReview(id, flow.customerId);
  await repo.setReviewInput(flow.customerId, flow.userId, null);
  if (action === "send" && review) return send(flow, review, rev);
  if (!review || !isOpen(review)) return flow.reply(msg.closedMessage(review));
  if (action === "skip") {
    const skipped = await repo.setReviewStatus(id, ["new", "open"], "skipped");
    return flow.reply(skipped ? msg.SKIPPED : msg.closedMessage(await repo.getReview(id, flow.customerId)));
  }
  const mode = action === "write" ? "write" : "revise";
  await repo.setReviewInput(flow.customerId, flow.userId, { mode, reviewId: id, expiresAt: new Date(Date.now() + INPUT_TTL_MS) });
  return flow.reply(mode === "write" ? msg.ASK_WRITE : msg.ASK_REVISE);
}

async function handleInput(flow: Flow, input: { mode: repo.ReviewInputMode; reviewId: string }, text: string): Promise<void> {
  const problem = input.mode === "write" && !msg.isCancel(text) ? msg.replyProblem(text) : undefined;
  if (problem) return flow.reply({ message: problem }); // 送り直しを待つ
  await repo.setReviewInput(flow.customerId, flow.userId, null);
  if (msg.isCancel(text)) return flow.reply(msg.INPUT_CANCELLED);

  const review = await repo.getReview(input.reviewId, flow.customerId);
  if (!review || !isOpen(review)) return flow.reply(msg.closedMessage(review));
  if (input.mode === "write") {
    const updated = await repo.setReviewDraft(review.id, text);
    if (!updated) return flow.reply(msg.closedMessage(await repo.getReview(review.id, flow.customerId)));
    return show(flow, "この内容で返信します。よろしいですか？", updated);
  }
  const suggested = await suggestDraft(flow, review, text);
  if (suggested.ok) return show(flow, "案を直しました。", suggested.review);
  return show(flow, msg.aiFailedMessage(suggested.reason), (await repo.getReview(review.id, flow.customerId)) ?? review);
}

/** 返信していない口コミのうち、一番新しいものを出す。 */
async function showNext(flow: Flow): Promise<void> {
  const fetched = await fetchReviews(flow);
  if (!fetched.ok) return flow.reply({ message: msg.failedMessage("口コミを確認できませんでした", fetched.code) });
  const waiting = fetched.reviews.filter((r) => !r.replied);
  const known = await repo.findReviewStatuses(flow.customerId, flow.location.location_id, waiting.map((r) => r.reviewId));
  const left = waiting
    .filter((r) => !["replying", "replied", "skipped"].includes(known.get(r.reviewId) ?? "open"))
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  if (left.length === 0) return flow.reply(msg.NONE_LEFT);

  let review = await repo.saveReview(contentOf(left[0]));
  await repo.setReviewStatus(review.id, ["new"], "open");
  if (!review.draft) {
    const suggested = await suggestDraft(flow, review);
    if (suggested.ok) review = suggested.review;
  }
  const heading = left.length === 1 ? "返信していない口コミです。" : `返信していない口コミが${left.length}件あります。新しいものから出します。`;
  return show(flow, heading, review);
}

async function send(flow: Flow, review: repo.ReviewRecord, rev: number): Promise<void> {
  if (!(await repo.claimReviewReply(review.id, rev))) {
    const current = (await repo.getReview(review.id, flow.customerId)) ?? review;
    if (!isOpen(current)) return flow.reply(msg.closedMessage(current));
    return show(flow, "その後、返信の案が変わっています。今の案を確認してください。", current);
  }
  try {
    await sendClaimed(flow, review);
  } finally {
    // 返信済みになっていなければ、もう一度押せる状態に戻す
    await repo.setReviewStatus(review.id, ["replying"], "open");
  }
}

async function sendClaimed(flow: Flow, review: repo.ReviewRecord): Promise<void> {
  const fetched = await fetchReviews(flow);
  if (!fetched.ok) return flow.reply({ message: msg.failedMessage("返信できませんでした", fetched.code) });
  const latest = fetched.reviews.find((r) => r.reviewId === review.reviewId && r.locationId === review.locationId);
  if (!latest) return flow.reply(msg.NOT_ON_GOOGLE);
  if (latest.replied) {
    await repo.setReviewStatus(review.id, ["replying"], "replied");
    return flow.reply(msg.ALREADY_ON_GOOGLE);
  }
  if (latest.comment !== review.comment || latest.rating !== review.rating) {
    const updated = await repo.saveReview(contentOf(latest));
    await repo.setReviewStatus(review.id, ["replying"], "open");
    return show(flow, "口コミの内容が書き換えられています。返信はまだ送っていません。新しい内容を確認してください。", updated);
  }
  const result = await flow.callTool(REVIEW_REPLY_TOOL, {
    accountId: flow.location.account_id,
    locationId: review.locationId,
    reviewId: review.reviewId,
    comment: review.draft,
  });
  if (!result.ok) return flow.reply({ message: msg.failedMessage("返信できませんでした", result.error.code) });
  await repo.setReviewStatus(review.id, ["replying"], "replied");
  return flow.reply(msg.REPLIED);
}

const isOpen = (review: repo.ReviewRecord): boolean => review.status === "new" || review.status === "open";
const show = (flow: Flow, heading: string, review: repo.ReviewRecord): Promise<void> => flow.reply(msg.reviewMessage(heading, review, aiConfigured()));
