import { and, asc, eq, isNull, lt, ne, or, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { getDb } from "../client.js";
import * as schema from "../schema.js";

const { customers, lineDestinations } = schema;

type Db = NodePgDatabase<typeof schema>;

export const LINE_EVENT_KINDS = ["message", "postback", "friend", "other"] as const;
export type LineEventKind = (typeof LINE_EVENT_KINDS)[number];

export const MAX_LINE_DESTINATIONS = 5;

export interface LineDestinationInput {
  name: string;
  url: string;
  kinds: LineEventKind[];
  includeStaff: boolean;
  enabled: boolean;
}

export interface LineDestination extends LineDestinationInput {
  id: string;
  lastOk: boolean | null;
  lastDetail: string | null;
  lastAt: Date | null;
}

function toDestination(row: typeof lineDestinations.$inferSelect): LineDestination {
  const { id, name, url, includeStaff, enabled, lastOk, lastDetail, lastAt } = row;
  return { id, name, url, kinds: row.kinds as LineEventKind[], includeStaff, enabled, lastOk, lastDetail, lastAt };
}

export async function listLineDestinations(customerId: string, db: Db = getDb()): Promise<LineDestination[]> {
  const rows = await db
    .select()
    .from(lineDestinations)
    .where(eq(lineDestinations.customerId, customerId))
    .orderBy(asc(lineDestinations.createdAt));
  return rows.map(toDestination);
}

export async function findLineDestination(customerId: string, id: string, db: Db = getDb()): Promise<LineDestination | undefined> {
  const [row] = await db
    .select()
    .from(lineDestinations)
    .where(and(eq(lineDestinations.customerId, customerId), eq(lineDestinations.id, id)))
    .limit(1);
  return row ? toDestination(row) : undefined;
}

/** 上限を超える時は limit、同じURLがある時は duplicate。同時に追加されても上限を超えないよう、顧客の行をロックして数える。 */
export async function addLineDestination(
  customerId: string,
  input: LineDestinationInput,
  db: Db = getDb(),
): Promise<"added" | "limit" | "duplicate"> {
  return db.transaction(async (tx) => {
    await tx.select({ id: customers.id }).from(customers).where(eq(customers.id, customerId)).for("update");
    const existing = await tx
      .select({ url: lineDestinations.url })
      .from(lineDestinations)
      .where(eq(lineDestinations.customerId, customerId));
    if (existing.some((d) => d.url === input.url)) return "duplicate";
    if (existing.length >= MAX_LINE_DESTINATIONS) return "limit";
    await tx.insert(lineDestinations).values({ customerId, ...input });
    return "added";
  });
}

/** 自分の顧客の転送先だけを変更できる。URLが変わったら前回の結果は消す。 */
export async function updateLineDestination(
  customerId: string,
  id: string,
  input: LineDestinationInput,
  db: Db = getDb(),
): Promise<"updated" | "duplicate" | "not_found"> {
  return db.transaction(async (tx) => {
    const others = await tx
      .select({ id: lineDestinations.id })
      .from(lineDestinations)
      .where(and(eq(lineDestinations.customerId, customerId), eq(lineDestinations.url, input.url), ne(lineDestinations.id, id)));
    if (others.length > 0) return "duplicate";
    const keep = <T>(column: T) => sql`case when ${lineDestinations.url} = ${input.url} then ${column} end`;
    const rows = await tx
      .update(lineDestinations)
      .set({
        ...input,
        lastOk: keep(lineDestinations.lastOk),
        lastDetail: keep(lineDestinations.lastDetail),
        lastAt: keep(lineDestinations.lastAt),
      })
      .where(and(eq(lineDestinations.customerId, customerId), eq(lineDestinations.id, id)))
      .returning({ id: lineDestinations.id });
    return rows.length > 0 ? "updated" : "not_found";
  });
}

export async function deleteLineDestination(customerId: string, id: string, db: Db = getDb()): Promise<boolean> {
  const rows = await db
    .delete(lineDestinations)
    .where(and(eq(lineDestinations.customerId, customerId), eq(lineDestinations.id, id)))
    .returning({ id: lineDestinations.id });
  return rows.length > 0;
}

/** 直近の結果を残す。通知のたびに書き込まないよう、結果が同じなら1分に1回だけ更新する。 */
export async function recordLineDestinationResult(
  id: string,
  result: { ok: boolean; detail: string },
  now = new Date(),
  db: Db = getDb(),
): Promise<void> {
  await db
    .update(lineDestinations)
    .set({ lastOk: result.ok, lastDetail: result.detail, lastAt: now })
    .where(
      and(
        eq(lineDestinations.id, id),
        or(isNull(lineDestinations.lastAt), ne(lineDestinations.lastDetail, result.detail), lt(lineDestinations.lastAt, new Date(now.getTime() - 60_000))),
      ),
    );
}
