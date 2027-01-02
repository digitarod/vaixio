import { and, asc, desc, eq, gt, inArray, isNotNull, lt, or } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { isFree, type Period, ReservationOptions } from "../../domain/reservation.js";
import { getDb } from "../client.js";
import * as schema from "../schema.js";

/** LINE予約の設定・予約・途中の予約（specs/line-reservation.md）。 */
const { customers, reservationSessions, reservationSettings, reservations } = schema;
type Db = NodePgDatabase<typeof schema>;

export type ReservationStatus = "holding" | "booked" | "cancelling" | "cancelled" | "failed";
/** 時間をふさいでいる状態 */
const ACTIVE: ReservationStatus[] = ["holding", "booked", "cancelling"];

export interface ReservationRecord {
  id: string;
  customerId: string;
  userId: string | null;
  guestName: string | null;
  menuName: string;
  startsAt: Date;
  endsAt: Date;
  status: ReservationStatus;
}

export interface ReservationSession {
  id: string;
  menuId: string;
  startsAt: Date;
  guestName: string | null;
}

const toRecord = (row: typeof reservations.$inferSelect): ReservationRecord => ({ ...row, status: row.status as ReservationStatus });

export async function findReservationSettings(
  customerId: string,
  db: Db = getDb(),
): Promise<{ enabled: boolean; options: ReservationOptions } | undefined> {
  const [row] = await db.select().from(reservationSettings).where(eq(reservationSettings.customerId, customerId)).limit(1);
  return row && { enabled: row.enabled, options: ReservationOptions.parse(row) };
}

export async function saveReservationSettings(customerId: string, enabled: boolean, options: ReservationOptions, db: Db = getDb()): Promise<void> {
  const values = { enabled, ...options };
  await db
    .insert(reservationSettings)
    .values({ customerId, ...values })
    .onConflictDoUpdate({ target: reservationSettings.customerId, set: { ...values, updatedAt: new Date() } });
}

/** 期間に重なる、時間をふさいでいる予約。 */
export async function listTaken(customerId: string, from: Date, to: Date, db: Db = getDb()): Promise<Period[]> {
  return db
    .select({ start: reservations.startsAt, end: reservations.endsAt })
    .from(reservations)
    .where(and(eq(reservations.customerId, customerId), inArray(reservations.status, ACTIVE), lt(reservations.startsAt, to), gt(reservations.endsAt, from)));
}

export type HoldResult = { ok: true; reservation: ReservationRecord } | { ok: false; reason: "taken" | "limit" };

/**
 * 時間を押さえる。お店ごとに順番に処理するので、同時に押されても受けられる数を超えない。
 * busy は直前に調べたカレンダーの予定。
 */
export async function holdReservation(
  input: { customerId: string; userId: string; guestName: string; menuName: string; slot: Period; busy: Period[]; maxPerUser: number | null },
  now = new Date(),
  db: Db = getDb(),
): Promise<HoldResult> {
  const { customerId, userId, slot } = input;
  return db.transaction(async (tx): Promise<HoldResult> => {
    const [settings] = await tx.select().from(reservationSettings).where(eq(reservationSettings.customerId, customerId)).for("update");
    if (!settings?.enabled) return { ok: false, reason: "taken" };
    const options = ReservationOptions.parse(settings);
    if (input.maxPerUser !== null && (await listUserReservations(customerId, userId, now, tx)).length >= input.maxPerUser) {
      return { ok: false, reason: "limit" };
    }
    const gap = options.bufferMinutes * 60_000;
    const taken = await listTaken(customerId, new Date(slot.start.getTime() - gap), new Date(slot.end.getTime() + gap), tx);
    if (!isFree(options, slot, input.busy, taken)) return { ok: false, reason: "taken" };
    const [row] = await tx
      .insert(reservations)
      .values({ customerId, userId, guestName: input.guestName, menuName: input.menuName, startsAt: slot.start, endsAt: slot.end })
      .returning();
    return { ok: true, reservation: toRecord(row) };
  });
}

/** 状態を進める。今の状態が from でなければ何もせず false（二重に押されても、通るのは1回だけ）。 */
export async function moveReservation(id: string, from: ReservationStatus[], to: ReservationStatus, db: Db = getDb()): Promise<boolean> {
  const rows = await db
    .update(reservations)
    .set({ status: to, updatedAt: new Date() })
    .where(and(eq(reservations.id, id), inArray(reservations.status, from)))
    .returning({ id: reservations.id });
  return rows.length > 0;
}

export async function getReservation(id: string, customerId: string, db: Db = getDb()): Promise<ReservationRecord | undefined> {
  const [row] = await db
    .select()
    .from(reservations)
    .where(and(eq(reservations.id, id), eq(reservations.customerId, customerId)))
    .limit(1);
  return row && toRecord(row);
}

/** お客様の、これからの予約。 */
export async function listUserReservations(customerId: string, userId: string, now = new Date(), db: Db = getDb()): Promise<ReservationRecord[]> {
  const rows = await db
    .select()
    .from(reservations)
    .where(
      and(
        eq(reservations.customerId, customerId),
        eq(reservations.userId, userId),
        inArray(reservations.status, ["holding", "booked"]),
        gt(reservations.startsAt, now),
      ),
    )
    .orderBy(asc(reservations.startsAt));
  return rows.map(toRecord);
}

/** お店の、これからの予約（画面の一覧）。 */
export async function listUpcoming(customerId: string, now = new Date(), limit = 100, db: Db = getDb()): Promise<ReservationRecord[]> {
  const rows = await db
    .select()
    .from(reservations)
    .where(and(eq(reservations.customerId, customerId), eq(reservations.status, "booked"), gt(reservations.endsAt, now)))
    .orderBy(asc(reservations.startsAt))
    .limit(limit);
  return rows.map(toRecord);
}

/** 前に使ったお名前。 */
export async function findLastGuestName(customerId: string, userId: string, db: Db = getDb()): Promise<string | undefined> {
  const [row] = await db
    .select({ name: reservations.guestName })
    .from(reservations)
    .where(and(eq(reservations.customerId, customerId), eq(reservations.userId, userId), isNotNull(reservations.guestName), inArray(reservations.status, ["booked", "cancelled"])))
    .orderBy(desc(reservations.createdAt))
    .limit(1);
  return row?.name ?? undefined;
}

/** 途中の予約を作り直す（前の途中の予約のボタンは使えなくなる）。 */
export async function startSession(
  input: { customerId: string; userId: string; menuId: string; startsAt: Date; guestName: string | null; expiresAt: Date },
  db: Db = getDb(),
): Promise<ReservationSession> {
  return db.transaction(async (tx) => {
    await endSession(input.customerId, input.userId, tx);
    const [row] = await tx.insert(reservationSessions).values(input).returning();
    return row;
  });
}

export async function findSession(customerId: string, userId: string, now = new Date(), db: Db = getDb()): Promise<ReservationSession | undefined> {
  const [row] = await db
    .select()
    .from(reservationSessions)
    .where(and(eq(reservationSessions.customerId, customerId), eq(reservationSessions.userId, userId), gt(reservationSessions.expiresAt, now)))
    .limit(1);
  return row;
}

/** 確定のために途中の予約を取り出す。同時に押されても、取り出せるのは1回だけ。 */
export async function takeSession(id: string, customerId: string, userId: string, now = new Date(), db: Db = getDb()): Promise<ReservationSession | undefined> {
  const [row] = await db
    .delete(reservationSessions)
    .where(
      and(
        eq(reservationSessions.id, id),
        eq(reservationSessions.customerId, customerId),
        eq(reservationSessions.userId, userId),
        isNotNull(reservationSessions.guestName),
        gt(reservationSessions.expiresAt, now),
      ),
    )
    .returning();
  return row;
}

export async function endSession(customerId: string, userId: string, db: Db = getDb()): Promise<void> {
  await db.delete(reservationSessions).where(and(eq(reservationSessions.customerId, customerId), eq(reservationSessions.userId, userId)));
}

/** カレンダーの操作の途中で止まったままの予約。 */
export async function listStuck(before: Date, db: Db = getDb()): Promise<Array<ReservationRecord & { slug: string }>> {
  const rows = await db
    .select({ reservation: reservations, slug: customers.slug })
    .from(reservations)
    .innerJoin(customers, eq(reservations.customerId, customers.id))
    .where(and(inArray(reservations.status, ["holding", "cancelling"]), lt(reservations.updatedAt, before)));
  return rows.map((r) => ({ ...toRecord(r.reservation), slug: r.slug }));
}

/** お客様の情報を消す。期限の切れた途中の予約も消す。 */
export async function purgeReservations(before: Date, now = new Date(), db: Db = getDb()): Promise<void> {
  await db
    .update(reservations)
    .set({ userId: null, guestName: null })
    .where(and(lt(reservations.endsAt, before), or(isNotNull(reservations.userId), isNotNull(reservations.guestName))));
  await db.delete(reservationSessions).where(lt(reservationSessions.expiresAt, now));
}
