import { and, eq, gt, gte, inArray, isNotNull, lt, or, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { getDb } from "../client.js";
import * as schema from "../schema.js";
import type { LineGoogleLocation } from "./line-settings.js";

/** LINEで返信するGoogleの口コミ（specs/review-reply.md §5）。 */
const { customers, googleReviews, lineSenders, lineSettings } = schema;
type Db = NodePgDatabase<typeof schema>;

export type ReviewStatus = "new" | "open" | "replying" | "replied" | "skipped" | "expired";
export type ReviewInputMode = "write" | "revise";
/** 返信の途中でサーバーが止まった時、この時間が過ぎたら押し直せる。Googleへの返信は上書きなので二重にはならない。 */
const REPLYING_TIMEOUT_MS = 5 * 60 * 1000;

export interface ReviewRecord {
  id: string;
  customerId: string;
  locationId: string;
  reviewId: string;
  status: ReviewStatus;
  rating: number;
  reviewerName: string | null;
  comment: string | null;
  draft: string | null;
  draftRev: number;
  aiCount: number;
}

export interface ReviewContent {
  customerId: string;
  locationId: string;
  reviewId: string;
  rating: number;
  reviewerName: string | null;
  comment: string | null;
}

const toRecord = (row: typeof googleReviews.$inferSelect): ReviewRecord => ({ ...row, status: row.status as ReviewStatus });

/** 口コミを保存する。保存済みなら内容だけ最新にし、30日で消した分は、もう一度扱える状態に戻す。 */
export async function saveReview(content: ReviewContent, db: Db = getDb()): Promise<ReviewRecord> {
  const { rating, reviewerName, comment } = content;
  const [row] = await db
    .insert(googleReviews)
    .values(content)
    .onConflictDoUpdate({
      target: [googleReviews.customerId, googleReviews.locationId, googleReviews.reviewId],
      set: {
        rating,
        reviewerName,
        comment,
        // 30日の保存期間を数え直す（本文を新しく受け取ったため）
        createdAt: sql`case when ${googleReviews.status} = 'expired' then now() else ${googleReviews.createdAt} end`,
        status: sql`case when ${googleReviews.status} = 'expired' then 'open' else ${googleReviews.status} end`,
        updatedAt: new Date(),
      },
    })
    .returning();
  return toRecord(row);
}

export async function findReviewStatuses(
  customerId: string,
  locationId: string,
  reviewIds: string[],
  db: Db = getDb(),
): Promise<Map<string, ReviewStatus>> {
  if (reviewIds.length === 0) return new Map();
  const rows = await db
    .select({ reviewId: googleReviews.reviewId, status: googleReviews.status })
    .from(googleReviews)
    .where(and(eq(googleReviews.customerId, customerId), eq(googleReviews.locationId, locationId), inArray(googleReviews.reviewId, reviewIds)));
  return new Map(rows.map((r) => [r.reviewId, r.status as ReviewStatus]));
}

export async function getReview(id: string, customerId: string, db: Db = getDb()): Promise<ReviewRecord | undefined> {
  const [row] = await db
    .select()
    .from(googleReviews)
    .where(and(eq(googleReviews.id, id), eq(googleReviews.customerId, customerId)))
    .limit(1);
  return row ? toRecord(row) : undefined;
}

/** 返信の案を入れ替え、版番号を進める（前の案のボタンは使えなくなる）。返信できる状態でなければ undefined。 */
export async function setReviewDraft(id: string, draft: string | null, db: Db = getDb()): Promise<ReviewRecord | undefined> {
  const [row] = await db
    .update(googleReviews)
    .set({ draft, draftRev: sql`${googleReviews.draftRev} + 1`, updatedAt: new Date() })
    .where(and(eq(googleReviews.id, id), inArray(googleReviews.status, ["new", "open"])))
    .returning();
  return row ? toRecord(row) : undefined;
}

export async function setReviewStatus(id: string, from: ReviewStatus[], to: ReviewStatus, db: Db = getDb()): Promise<boolean> {
  const rows = await db
    .update(googleReviews)
    .set({ status: to, updatedAt: new Date() })
    .where(and(eq(googleReviews.id, id), inArray(googleReviews.status, from)))
    .returning({ id: googleReviews.id });
  return rows.length > 0;
}

/** 見せた案（rev）のままの時だけ返信を始める。同時に押されても、通るのは1回だけ。 */
export async function claimReviewReply(id: string, rev: number, now = new Date(), db: Db = getDb()): Promise<boolean> {
  const rows = await db
    .update(googleReviews)
    .set({ status: "replying", updatedAt: now })
    .where(
      and(
        eq(googleReviews.id, id),
        eq(googleReviews.draftRev, rev),
        isNotNull(googleReviews.draft),
        or(
          inArray(googleReviews.status, ["new", "open"]),
          and(eq(googleReviews.status, "replying"), lt(googleReviews.updatedAt, new Date(now.getTime() - REPLYING_TIMEOUT_MS))),
        ),
      ),
    )
    .returning({ id: googleReviews.id });
  return rows.length > 0;
}

export async function countReviewAi(id: string, db: Db = getDb()): Promise<void> {
  await db.update(googleReviews).set({ aiCount: sql`${googleReviews.aiCount} + 1` }).where(eq(googleReviews.id, id));
}

export async function sumReviewAi(customerId: string, since: Date, db: Db = getDb()): Promise<number> {
  const [row] = await db
    .select({ total: sql<string>`coalesce(sum(${googleReviews.aiCount}), 0)` })
    .from(googleReviews)
    .where(and(eq(googleReviews.customerId, customerId), gte(googleReviews.createdAt, since)));
  return Number(row.total);
}

/** 本文・名前・案を消す。番号と、返信済み・返信しないの状態は残す。 */
export async function purgeOldReviews(before: Date, db: Db = getDb()): Promise<number> {
  const rows = await db
    .update(googleReviews)
    .set({
      comment: null,
      reviewerName: null,
      draft: null,
      draftRev: sql`${googleReviews.draftRev} + 1`,
      status: sql`case when ${googleReviews.status} in ('replied', 'skipped') then ${googleReviews.status} else 'expired' end`,
    })
    .where(
      and(
        lt(googleReviews.createdAt, before),
        or(
          inArray(googleReviews.status, ["new", "open", "replying"]),
          isNotNull(googleReviews.comment),
          isNotNull(googleReviews.reviewerName),
          isNotNull(googleReviews.draft),
        ),
      ),
    )
    .returning({ id: googleReviews.id });
  return rows.length;
}

/** 次に届く文章を、この口コミへの返信（write）か直しの依頼（revise）として扱う。null で終える。 */
export async function setReviewInput(
  customerId: string,
  userId: string,
  input: { mode: ReviewInputMode; reviewId: string; expiresAt: Date } | null,
  db: Db = getDb(),
): Promise<void> {
  await db
    .update(lineSenders)
    .set({ inputMode: input?.mode ?? null, inputReviewId: input?.reviewId ?? null, inputExpiresAt: input?.expiresAt ?? null })
    .where(and(eq(lineSenders.customerId, customerId), eq(lineSenders.userId, userId)));
}

export async function findReviewInput(
  customerId: string,
  userId: string,
  now = new Date(),
  db: Db = getDb(),
): Promise<{ mode: ReviewInputMode; reviewId: string } | undefined> {
  const [row] = await db
    .select({ mode: lineSenders.inputMode, reviewId: lineSenders.inputReviewId })
    .from(lineSenders)
    .where(and(eq(lineSenders.customerId, customerId), eq(lineSenders.userId, userId), gt(lineSenders.inputExpiresAt, now)))
    .limit(1);
  return row?.mode && row.reviewId ? { mode: row.mode as ReviewInputMode, reviewId: row.reviewId } : undefined;
}

export interface ReviewShop {
  customerId: string;
  slug: string;
  displayName: string | null;
  location: LineGoogleLocation;
  since: Date;
}

/** 新しい口コミの通知がオンで、LINEの連携とGoogleの店舗がそろっているお店。 */
export async function listReviewShops(db: Db = getDb()): Promise<ReviewShop[]> {
  const rows = await db
    .select({
      customerId: lineSettings.customerId,
      slug: customers.slug,
      displayName: customers.displayName,
      location: lineSettings.googleLocation,
      since: lineSettings.reviewNotifySince,
    })
    .from(lineSettings)
    .innerJoin(customers, eq(lineSettings.customerId, customers.id))
    .where(and(isNotNull(lineSettings.reviewNotifySince), isNotNull(lineSettings.channelSecretEnc), isNotNull(lineSettings.googleLocation)));
  return rows.flatMap((r) => (r.since && r.location ? [{ ...r, since: r.since, location: r.location as LineGoogleLocation }] : []));
}

export async function setReviewNotice(customerId: string, since: Date | null, db: Db = getDb()): Promise<void> {
  await db
    .update(lineSettings)
    .set({ reviewNotifySince: since, reviewCheckedAt: null, reviewError: null, updatedAt: new Date() })
    .where(eq(lineSettings.customerId, customerId));
}

export async function recordReviewCheck(customerId: string, at: Date, error: string | null, db: Db = getDb()): Promise<void> {
  await db.update(lineSettings).set({ reviewCheckedAt: at, reviewError: error }).where(eq(lineSettings.customerId, customerId));
}
