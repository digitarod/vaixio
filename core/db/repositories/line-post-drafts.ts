import { and, eq, gt, inArray, lte } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { getDb } from "../client.js";
import * as schema from "../schema.js";

const { linePostDrafts } = schema;

/** specs/line-image-crosspost.md §8 の状態。 */
export type LineDraftStatus =
  | "collecting"
  | "awaiting_caption"
  | "awaiting_confirm"
  | "posting"
  | "posted"
  | "partially_failed"
  | "failed"
  | "cancelled"
  | "expired";

export const OPEN_DRAFT_STATUSES: LineDraftStatus[] = ["collecting", "awaiting_caption", "awaiting_confirm"];

export interface LineDraftMedia {
  media_id: string;
  url: string;
  line_message_id: string;
  image_set_id?: string;
  image_set_index?: number;
  image_set_total?: number;
  width?: number;
  height?: number;
  received_at: string;
}

export interface LineDraftResult {
  target: string;
  ok: boolean;
  id?: string;
  error_code?: string;
  message?: string;
}

export interface LineDraft {
  id: string;
  customerId: string;
  senderId: string;
  status: LineDraftStatus;
  caption: string | null;
  media: LineDraftMedia[];
  results: LineDraftResult[] | null;
  createdAt: Date;
  updatedAt: Date;
  expiresAt: Date;
}

type Db = NodePgDatabase<typeof schema>;
type Row = typeof linePostDrafts.$inferSelect;

function toDraft(row: Row): LineDraft {
  return {
    ...row,
    status: row.status as LineDraftStatus,
    media: (row.media ?? []) as LineDraftMedia[],
    results: (row.results ?? null) as LineDraftResult[] | null,
  };
}

export async function createLineDraft(
  input: { customerId: string; senderId: string; expiresAt: Date },
  db: Db = getDb(),
): Promise<LineDraft> {
  const [row] = await db.insert(linePostDrafts).values({ ...input, media: [] }).returning();
  return toDraft(row);
}

/** 送信者の開いている（期限内・未確定の）下書き。1人につき最大1つの運用。 */
export async function findOpenLineDraft(
  customerId: string,
  senderId: string,
  now = new Date(),
  db: Db = getDb(),
): Promise<LineDraft | undefined> {
  const [row] = await db
    .select()
    .from(linePostDrafts)
    .where(
      and(
        eq(linePostDrafts.customerId, customerId),
        eq(linePostDrafts.senderId, senderId),
        inArray(linePostDrafts.status, OPEN_DRAFT_STATUSES),
        gt(linePostDrafts.expiresAt, now),
      ),
    )
    .limit(1);
  return row ? toDraft(row) : undefined;
}

export async function getLineDraft(id: string, customerId: string, db: Db = getDb()): Promise<LineDraft | undefined> {
  const [row] = await db
    .select()
    .from(linePostDrafts)
    .where(and(eq(linePostDrafts.id, id), eq(linePostDrafts.customerId, customerId)))
    .limit(1);
  return row ? toDraft(row) : undefined;
}

export interface LineDraftPatch {
  status?: LineDraftStatus;
  caption?: string | null;
  media?: LineDraftMedia[];
  results?: LineDraftResult[];
}

export async function updateLineDraft(id: string, patch: LineDraftPatch, db: Db = getDb()): Promise<void> {
  await db.update(linePostDrafts).set({ ...patch, updatedAt: new Date() }).where(eq(linePostDrafts.id, id));
}

/**
 * 状態が from のいずれかの時だけ to に変える（条件付き更新）。
 * [投稿する]の二重押しで二重投稿しないため、更新できたかどうかを返す。
 */
export async function transitionLineDraft(
  id: string,
  from: LineDraftStatus[],
  to: LineDraftStatus,
  db: Db = getDb(),
): Promise<boolean> {
  const rows = await db
    .update(linePostDrafts)
    .set({ status: to, updatedAt: new Date() })
    .where(and(eq(linePostDrafts.id, id), inArray(linePostDrafts.status, from)))
    .returning({ id: linePostDrafts.id });
  return rows.length > 0;
}

/** 期限を過ぎた未確定の下書きを expired にし、画像を消せるよう対象を返す。 */
export async function expireStaleLineDrafts(now = new Date(), db: Db = getDb()): Promise<LineDraft[]> {
  const rows = await db
    .update(linePostDrafts)
    .set({ status: "expired", updatedAt: now })
    .where(and(inArray(linePostDrafts.status, OPEN_DRAFT_STATUSES), lte(linePostDrafts.expiresAt, now)))
    .returning();
  return rows.map(toDraft);
}
