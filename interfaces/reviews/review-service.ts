import { z } from "zod";
import * as repo from "../../core/db/repositories/google-reviews.js";
import type { LineGoogleLocation } from "../../core/db/repositories/line-settings.js";
import type { ToolInvocationResult } from "../../core/domain/schemas.js";

/** 口コミの取得とAIの案（specs/review-reply.md §2〜§4）。通知のジョブとLINEのやり取りで共用する。 */
export const REVIEW_LIST_TOOL = "google_business_profile.review.list";
export const REVIEW_REPLY_TOOL = "google_business_profile.review.reply";
export const SUGGEST_TOOL = "ai_writer.review_reply.suggest";
const REQUIRED_TOOLS = [REVIEW_LIST_TOOL, REVIEW_REPLY_TOOL, SUGGEST_TOOL, "line.message.send", "line.message.reply"];

const PAGE_SIZE = 50;
const AI_LIMIT_PER_REVIEW = 10;
const AI_LIMIT_PER_MONTH = 200;
const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

export function reviewsAvailable(allowedTools: string[]): boolean {
  return REQUIRED_TOOLS.every((name) => allowedTools.includes(name));
}

/** AIの鍵がある環境か。無ければ、AIのボタンを出さない。 */
export function aiConfigured(): boolean {
  return Boolean(process.env.ANTHROPIC_API_KEY);
}

export interface ReviewContext {
  customerId: string;
  shopName: string | null;
  location: LineGoogleLocation;
  callTool(toolName: string, args: Record<string, unknown>, options?: { background?: boolean }): Promise<ToolInvocationResult>;
}

const ReviewList = z.object({
  reviews: z.array(
    z.object({
      reviewId: z.string(),
      reviewerName: z.string().optional(),
      starRating: z.string().optional(),
      comment: z.string().optional(),
      createTime: z.string().optional(),
      reply: z.string().optional(),
    }),
  ),
});
const Suggestion = z.object({ reply: z.string().min(1) });

export interface FetchedReview extends repo.ReviewContent {
  createdAt: Date;
  replied: boolean;
}

const STARS: Record<string, number> = { ONE: 1, TWO: 2, THREE: 3, FOUR: 4, FIVE: 5 };

/** 更新が新しい順に50件。星の数が分からないものは扱わない。 */
export async function fetchReviews(ctx: ReviewContext): Promise<{ ok: true; reviews: FetchedReview[] } | { ok: false; code: string }> {
  const { account_id: accountId, location_id: locationId } = ctx.location;
  const result = await ctx.callTool(REVIEW_LIST_TOOL, { accountId, locationId, pageSize: PAGE_SIZE }, { background: true });
  if (!result.ok) return { ok: false, code: result.error.code };
  const parsed = ReviewList.safeParse(result.data);
  if (!parsed.success) return { ok: false, code: "UNKNOWN" };
  const reviews = parsed.data.reviews.flatMap((r) => {
    const rating = STARS[r.starRating ?? ""];
    if (!rating) return [];
    return {
      customerId: ctx.customerId,
      locationId,
      reviewId: r.reviewId,
      rating,
      reviewerName: r.reviewerName ?? null,
      comment: r.comment ?? null,
      createdAt: new Date(r.createTime ?? 0),
      replied: r.reply !== undefined,
    };
  });
  return { ok: true, reviews };
}

export function contentOf(review: FetchedReview): repo.ReviewContent {
  const { customerId, locationId, reviewId, rating, reviewerName, comment } = review;
  return { customerId, locationId, reviewId, rating, reviewerName, comment };
}

/** AIの案を作って保存する。作れない時は理由だけを返し、手書きの返信は続けられる。 */
export async function suggestDraft(
  ctx: ReviewContext,
  review: repo.ReviewRecord,
  instruction?: string,
  now = new Date(),
): Promise<{ ok: true; review: repo.ReviewRecord } | { ok: false; reason: "limit" | "failed" }> {
  if (!aiConfigured()) return { ok: false, reason: "failed" };
  if (review.aiCount >= AI_LIMIT_PER_REVIEW || (await repo.sumReviewAi(ctx.customerId, monthStart(now))) >= AI_LIMIT_PER_MONTH) {
    return { ok: false, reason: "limit" };
  }
  const args: Record<string, unknown> = { rating: review.rating };
  if (review.comment) args.comment = review.comment.slice(0, 5000);
  if (ctx.shopName) args.shop_name = ctx.shopName.slice(0, 200);
  if (instruction) args.instruction = instruction.slice(0, 1000);
  if (instruction && review.draft) args.current = review.draft;
  const result = await ctx.callTool(SUGGEST_TOOL, args);
  const reply = result.ok ? Suggestion.safeParse(result.data).data?.reply : undefined;
  if (!reply) return { ok: false, reason: "failed" };
  await repo.countReviewAi(review.id);
  const updated = await repo.setReviewDraft(review.id, reply);
  return updated ? { ok: true, review: updated } : { ok: false, reason: "failed" };
}

/** 日本時間での月の始まり。 */
function monthStart(now: Date): Date {
  const jst = new Date(now.getTime() + JST_OFFSET_MS);
  return new Date(Date.UTC(jst.getUTCFullYear(), jst.getUTCMonth(), 1) - JST_OFFSET_MS);
}
