import * as repo from "../../core/db/repositories/google-reviews.js";
import { listLineSenders } from "../../core/db/repositories/line-settings.js";
import type { Router } from "../../core/router/index.js";
import { log } from "../../core/telemetry/logger.js";
import { generateTraceId } from "../../core/telemetry/trace.js";
import { reviewMessage } from "../reviews/review-messages.js";
import { aiConfigured, contentOf, fetchReviews, type ReviewContext, reviewsAvailable, suggestDraft } from "../reviews/review-service.js";

/** 新しい口コミをLINEで知らせるジョブ（specs/review-reply.md §2）。30分おき、日本時間の8時〜21時。 */
const CHECK_INTERVAL_MS = 30 * 60 * 1000;
const RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_PER_RUN = 5;
const [OPEN_HOUR, CLOSE_HOUR] = [8, 21];

export function startReviewNoticeJob(router: Router): NodeJS.Timeout | undefined {
  if (!process.env.DATABASE_URL) return undefined;
  let running = false;
  const run = async (): Promise<void> => {
    if (running) return;
    running = true;
    try {
      await runReviewNotices(router);
    } catch (err) {
      await logFailure(undefined, err);
    } finally {
      running = false;
    }
  };
  void run();
  return setInterval(() => void run(), CHECK_INTERVAL_MS);
}

export async function runReviewNotices(router: Router, now = new Date()): Promise<void> {
  await repo.purgeOldReviews(new Date(now.getTime() - RETENTION_MS));
  const hour = (now.getUTCHours() + 9) % 24;
  if (hour < OPEN_HOUR || hour >= CLOSE_HOUR) return;
  for (const shop of await repo.listReviewShops()) {
    try {
      await checkShop(router, shop, now);
    } catch (err) {
      await logFailure(shop.slug, err);
      await repo.recordReviewCheck(shop.customerId, now, "UNKNOWN").catch(() => undefined);
    }
  }
}

async function checkShop(router: Router, shop: repo.ReviewShop, now: Date): Promise<void> {
  // 停止中のお店は空になる
  const tools = (await router.getCatalogFor(shop.slug)).map((e) => e.definition.name);
  if (!reviewsAvailable(tools)) return;
  const staff = await listLineSenders(shop.customerId);
  if (staff.length === 0) return;

  const traceId = generateTraceId();
  const ctx: ReviewContext = {
    customerId: shop.customerId,
    shopName: shop.displayName,
    location: shop.location,
    callTool: (toolName, args, options) =>
      router.handleToolCall({ toolName, args, customer: shop.slug, traceId, forceDryRun: false, background: options?.background }),
  };
  const fetched = await fetchReviews(ctx);
  if (!fetched.ok) return repo.recordReviewCheck(shop.customerId, now, fetched.code);

  const recent = fetched.reviews.filter((r) => !r.replied && r.createdAt > shop.since);
  const known = await repo.findReviewStatuses(shop.customerId, shop.location.location_id, recent.map((r) => r.reviewId));
  const fresh = recent
    .filter((r) => (known.get(r.reviewId) ?? "new") === "new")
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
    .slice(0, MAX_PER_RUN);

  let error: string | null = null;
  for (const item of fresh) {
    let review = await repo.saveReview(contentOf(item));
    if (!review.draft) {
      const suggested = await suggestDraft(ctx, review, undefined, now);
      if (suggested.ok) review = suggested.review;
    }
    const message = reviewMessage("Googleに新しい口コミが届きました。", review, aiConfigured());
    const sent = await Promise.all(staff.map((s) => ctx.callTool("line.message.send", { to: s.userId, ...message }, { background: true })));
    if (sent.some((r) => r.ok)) {
      await repo.setReviewStatus(review.id, ["new"], "open");
      continue;
    }
    // 誰にも届かなければ new のまま残し、次の回でやり直す
    error = "LINE_SEND_FAILED";
    break;
  }
  await repo.recordReviewCheck(shop.customerId, now, error);
}

async function logFailure(customer: string | undefined, err: unknown): Promise<void> {
  const message = err instanceof Error ? err.message : String(err);
  await log({
    trace_id: "job_review_notice",
    customer,
    phase: "job_failed",
    error_code: "UNKNOWN",
    message: `${message} / hint: google_reviews のマイグレーション適用とPostgresの稼働を確認してください`,
  });
}
