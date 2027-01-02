import { and, asc, eq, gte, inArray, isNotNull, isNull, lt, lte, ne, or, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { DEFAULT_RESERVATION_OPTIONS, type ReservationMenu } from "../../domain/reservation.js";
import { NotionMenuConfig, NotionRecordConfig } from "../../domain/reservation-notion.js";
import { getDb } from "../client.js";
import * as schema from "../schema.js";

/** LINE予約のNotionへの記録と、メニューの読み込みの設定・進み具合（specs/line-reservation.md §7）。 */
const { customers, reservationNotion, reservations, reservationSettings } = schema;
type Db = NodePgDatabase<typeof schema>;

/** 続けて失敗した時に、自動のやり直しをやめる回数 */
const MAX_TRIES = 30;
/** 処理の途中で止まっても、この時間が過ぎればやり直せる */
const LEASE_MS = 2 * 60 * 1000;

export interface ReservationNotion {
  record: NotionRecordConfig | null;
  recordSince: Date | null;
  menus: NotionMenuConfig | null;
  menusSyncedAt: Date | null;
  menusError: string | null;
}

export interface UnrecordedReservation {
  id: string;
  guestName: string | null;
  menuName: string;
  startsAt: Date;
  endsAt: Date;
  status: string;
  pageId: string | null;
  tries: number;
}

function toNotion(row: typeof reservationNotion.$inferSelect): ReservationNotion {
  return {
    record: row.record ? NotionRecordConfig.parse(row.record) : null,
    recordSince: row.recordSince,
    menus: row.menus ? NotionMenuConfig.parse(row.menus) : null,
    menusSyncedAt: row.menusSyncedAt,
    menusError: row.menusError,
  };
}

export async function findReservationNotion(customerId: string, db: Db = getDb()): Promise<ReservationNotion | undefined> {
  const [row] = await db.select().from(reservationNotion).where(eq(reservationNotion.customerId, customerId)).limit(1);
  return row && toNotion(row);
}

/** 記録先を決める。記録するのは、初めて決めた時より後の予約だけ。失敗していた分は、もう一度やり直す。 */
export async function saveRecordConfig(customerId: string, record: NotionRecordConfig | null, now = new Date(), db: Db = getDb()): Promise<void> {
  await db.transaction(async (tx) => {
    const current = await findReservationNotion(customerId, tx);
    const values = { record, recordSince: record ? (current?.recordSince ?? now) : null };
    await tx
      .insert(reservationNotion)
      .values({ customerId, ...values })
      .onConflictDoUpdate({ target: reservationNotion.customerId, set: values });
    // 表を変えた時は、前の表の行を書き換えに行かない
    const moved = current?.record?.sourceId !== record?.sourceId;
    await tx
      .update(reservations)
      .set({ notionTries: 0, notionNextAt: null, ...(moved ? { notionPageId: null } : {}) })
      .where(eq(reservations.customerId, customerId));
  });
}

export async function saveMenuConfig(customerId: string, menus: NotionMenuConfig | null, db: Db = getDb()): Promise<void> {
  const values = { menus, menusSyncedAt: null, menusError: null };
  await db
    .insert(reservationNotion)
    .values({ customerId, ...values })
    .onConflictDoUpdate({ target: reservationNotion.customerId, set: values });
}

/** 読み込んだメニューに入れ替える。読み込む表が途中で変わっていたら、何もしない。 */
export async function replaceMenus(customerId: string, sourceId: string, menus: ReservationMenu[], now = new Date(), db: Db = getDb()): Promise<void> {
  await db.transaction(async (tx) => {
    const updated = await tx
      .update(reservationNotion)
      .set({ menusSyncedAt: now, menusError: null })
      .where(and(eq(reservationNotion.customerId, customerId), sql`${reservationNotion.menus}->>'sourceId' = ${sourceId}`))
      .returning({ customerId: reservationNotion.customerId });
    if (updated.length === 0) return;
    await tx
      .insert(reservationSettings)
      .values({ customerId, ...DEFAULT_RESERVATION_OPTIONS, menus })
      .onConflictDoUpdate({ target: reservationSettings.customerId, set: { menus, updatedAt: now } });
  });
}

export async function recordMenusError(customerId: string, error: string, db: Db = getDb()): Promise<void> {
  await db.update(reservationNotion).set({ menusError: error }).where(eq(reservationNotion.customerId, customerId));
}

export async function listNotionShops(db: Db = getDb()): Promise<Array<ReservationNotion & { customerId: string; slug: string }>> {
  const rows = await db
    .select({ notion: reservationNotion, slug: customers.slug })
    .from(reservationNotion)
    .innerJoin(customers, eq(reservationNotion.customerId, customers.id))
    .where(or(isNotNull(reservationNotion.record), isNotNull(reservationNotion.menus)));
  return rows.map((r) => ({ ...toNotion(r.notion), customerId: r.notion.customerId, slug: r.slug }));
}

/** まだNotionに書いていない（または状態が変わった）予約を、ほかの処理と重ならないように取り出す。 */
export async function claimUnrecorded(customerId: string, since: Date, limit: number, now = new Date(), db: Db = getDb()): Promise<UnrecordedReservation[]> {
  return db.transaction(async (tx) => {
    const due = await tx
      .select({ id: reservations.id })
      .from(reservations)
      .where(
        and(
          eq(reservations.customerId, customerId),
          inArray(reservations.status, ["booked", "cancelled"]),
          or(isNull(reservations.notionStatus), ne(reservations.notionStatus, reservations.status)),
          gte(reservations.createdAt, since),
          isNotNull(reservations.guestName),
          lt(reservations.notionTries, MAX_TRIES),
          or(isNull(reservations.notionNextAt), lte(reservations.notionNextAt, now)),
        ),
      )
      .orderBy(asc(reservations.createdAt))
      .limit(limit)
      .for("update", { skipLocked: true });
    if (due.length === 0) return [];
    const rows = await tx
      .update(reservations)
      .set({ notionNextAt: new Date(now.getTime() + LEASE_MS) })
      .where(inArray(reservations.id, due.map((d) => d.id)))
      .returning();
    return rows.map((r) => ({ ...r, pageId: r.notionPageId, tries: r.notionTries }));
  });
}

/** 書き終えた状態を残す。書いている間に取り消されていれば、次の回でもう一度書く。 */
export async function markRecorded(id: string, status: string, pageId: string | null, db: Db = getDb()): Promise<void> {
  await db.update(reservations).set({ notionStatus: status, notionPageId: pageId, notionTries: 0, notionNextAt: null }).where(eq(reservations.id, id));
}

export async function markRecordFailed(id: string, nextAt: Date, db: Db = getDb()): Promise<void> {
  await db
    .update(reservations)
    .set({ notionTries: sql`${reservations.notionTries} + 1`, notionNextAt: nextAt })
    .where(eq(reservations.id, id));
}

/** 続けて失敗している予約の数（画面に出す）。 */
export async function countRecordFailures(customerId: string, tries: number, db: Db = getDb()): Promise<number> {
  const [row] = await db
    .select({ total: sql<string>`count(*)` })
    .from(reservations)
    .where(and(eq(reservations.customerId, customerId), gte(reservations.notionTries, tries)));
  return Number(row.total);
}
