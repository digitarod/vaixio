import { and, asc, desc, eq, isNotNull, isNull, lt, or, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { AnswerOptions, AnswerSourceConfig, AnswerTurn, MAX_ANSWER_SOURCES } from "../../domain/ai-answer.js";
import { getDb } from "../client.js";
import * as schema from "../schema.js";

/** 自動応答の設定・資料・やり取り・引き継いだ質問（specs/line-ai-answer.md）。 */
const { aiAnswerQuestions, aiAnswerSessions, aiAnswerSettings, aiAnswerSources, customers } = schema;
type Db = NodePgDatabase<typeof schema>;

export interface AnswerSource {
  id: string;
  config: AnswerSourceConfig;
  name: string;
  content: string;
  syncedAt: Date;
  error: string | null;
  alertedAt: Date | null;
}

export interface AnswerSession {
  history: AnswerTurn[];
  pausedUntil: Date | null;
  day: string;
  dayCount: number;
  updatedAt: Date;
}

const toSource = (row: typeof aiAnswerSources.$inferSelect): AnswerSource => ({ ...row, config: AnswerSourceConfig.parse(row.config) });
const mine = (customerId: string, userId: string) => and(eq(aiAnswerSessions.customerId, customerId), eq(aiAnswerSessions.userId, userId));

export async function findAnswerSettings(customerId: string, db: Db = getDb()): Promise<{ enabled: boolean; options: AnswerOptions } | undefined> {
  const [row] = await db.select().from(aiAnswerSettings).where(eq(aiAnswerSettings.customerId, customerId)).limit(1);
  return row && { enabled: row.enabled, options: AnswerOptions.parse(row) };
}

export async function saveAnswerSettings(customerId: string, enabled: boolean, options: AnswerOptions, db: Db = getDb()): Promise<void> {
  const values = { enabled, ...options, updatedAt: new Date() };
  await db
    .insert(aiAnswerSettings)
    .values({ customerId, ...values })
    .onConflictDoUpdate({ target: aiAnswerSettings.customerId, set: values });
}

export async function listAnswerSources(customerId: string, db: Db = getDb()): Promise<AnswerSource[]> {
  return (await db.select().from(aiAnswerSources).where(eq(aiAnswerSources.customerId, customerId)).orderBy(asc(aiAnswerSources.id))).map(toSource);
}

/** 上限に達していれば false。 */
export async function addAnswerSource(customerId: string, input: { config: AnswerSourceConfig; name: string; content: string }, db: Db = getDb()): Promise<boolean> {
  return db.transaction(async (tx) => {
    // 同時に追加されても上限を超えないよう、お店ごとに順番に処理する
    await tx.select({ id: customers.id }).from(customers).where(eq(customers.id, customerId)).for("update");
    if ((await listAnswerSources(customerId, tx)).length >= MAX_ANSWER_SOURCES) return false;
    await tx.insert(aiAnswerSources).values({ customerId, ...input });
    return true;
  });
}

export async function deleteAnswerSource(customerId: string, id: string, db: Db = getDb()): Promise<boolean> {
  const rows = await db
    .delete(aiAnswerSources)
    .where(and(eq(aiAnswerSources.customerId, customerId), eq(aiAnswerSources.id, id)))
    .returning({ id: aiAnswerSources.id });
  return rows.length > 0;
}

export async function saveSourceContent(id: string, name: string, content: string, now = new Date(), db: Db = getDb()): Promise<void> {
  await db.update(aiAnswerSources).set({ name, content, syncedAt: now, error: null, alertedAt: null }).where(eq(aiAnswerSources.id, id));
}

export async function recordSourceError(id: string, error: string, db: Db = getDb()): Promise<void> {
  await db.update(aiAnswerSources).set({ error }).where(eq(aiAnswerSources.id, id));
}

/** 読めない状態が続いていることを、1回だけ知らせるための印。 */
export async function claimSourceAlert(id: string, syncedBefore: Date, now = new Date(), db: Db = getDb()): Promise<boolean> {
  const rows = await db
    .update(aiAnswerSources)
    .set({ alertedAt: now })
    .where(and(eq(aiAnswerSources.id, id), isNull(aiAnswerSources.alertedAt), isNotNull(aiAnswerSources.error), lt(aiAnswerSources.syncedAt, syncedBefore)))
    .returning({ id: aiAnswerSources.id });
  return rows.length > 0;
}

export async function listAnswerSourceShops(db: Db = getDb()): Promise<Array<{ customerId: string; slug: string }>> {
  return db
    .selectDistinct({ customerId: customers.id, slug: customers.slug })
    .from(aiAnswerSources)
    .innerJoin(customers, eq(aiAnswerSources.customerId, customers.id));
}

export async function findAnswerSession(customerId: string, userId: string, db: Db = getDb()): Promise<AnswerSession | undefined> {
  const [row] = await db.select().from(aiAnswerSessions).where(mine(customerId, userId)).limit(1);
  return row && { ...row, history: AnswerTurn.array().parse(row.history) };
}

/** お客様1人の、その日の回数を数える。上限に達していれば false。 */
export async function countAnswerFor(customerId: string, userId: string, day: string, limit: number, now = new Date(), db: Db = getDb()): Promise<boolean> {
  const rows = await db
    .insert(aiAnswerSessions)
    .values({ customerId, userId, day, dayCount: 1, updatedAt: now })
    .onConflictDoUpdate({
      target: [aiAnswerSessions.customerId, aiAnswerSessions.userId],
      set: { day, dayCount: sql`case when ${aiAnswerSessions.day} = ${day} then ${aiAnswerSessions.dayCount} + 1 else 1 end` },
      setWhere: or(sql`${aiAnswerSessions.day} <> ${day}`, lt(aiAnswerSessions.dayCount, limit)),
    })
    .returning({ id: aiAnswerSessions.id });
  return rows.length > 0;
}

export async function saveAnswerHistory(customerId: string, userId: string, history: AnswerTurn[], now = new Date(), db: Db = getDb()): Promise<void> {
  await db.update(aiAnswerSessions).set({ history, updatedAt: now }).where(mine(customerId, userId));
}

/** 自動応答を休む。既に休んでいれば false（二重に知らせないため）。 */
export async function pauseAnswers(customerId: string, userId: string, day: string, until: Date, now = new Date(), db: Db = getDb()): Promise<boolean> {
  const rows = await db
    .insert(aiAnswerSessions)
    .values({ customerId, userId, day, pausedUntil: until, updatedAt: now })
    .onConflictDoUpdate({
      target: [aiAnswerSessions.customerId, aiAnswerSessions.userId],
      set: { pausedUntil: until, history: [], updatedAt: now },
      setWhere: or(isNull(aiAnswerSessions.pausedUntil), lt(aiAnswerSessions.pausedUntil, now)),
    })
    .returning({ id: aiAnswerSessions.id });
  return rows.length > 0;
}

/** 休んでいる相手をすべて再開する。 */
export async function resumeAnswers(customerId: string, db: Db = getDb()): Promise<void> {
  await db.update(aiAnswerSessions).set({ pausedUntil: null }).where(eq(aiAnswerSessions.customerId, customerId));
}

export async function countPaused(customerId: string, now = new Date(), db: Db = getDb()): Promise<number> {
  const [row] = await db
    .select({ total: sql<string>`count(*)` })
    .from(aiAnswerSessions)
    .where(and(eq(aiAnswerSessions.customerId, customerId), sql`${aiAnswerSessions.pausedUntil} > ${now.toISOString()}`));
  return Number(row.total);
}

export async function addUnanswered(customerId: string, question: string, now = new Date(), db: Db = getDb()): Promise<void> {
  await db.insert(aiAnswerQuestions).values({ customerId, question, createdAt: now });
}

export async function listUnanswered(customerId: string, limit = 50, db: Db = getDb()): Promise<Array<{ id: string; question: string; createdAt: Date }>> {
  return db
    .select({ id: aiAnswerQuestions.id, question: aiAnswerQuestions.question, createdAt: aiAnswerQuestions.createdAt })
    .from(aiAnswerQuestions)
    .where(eq(aiAnswerQuestions.customerId, customerId))
    .orderBy(desc(aiAnswerQuestions.createdAt))
    .limit(limit);
}

export async function deleteUnanswered(customerId: string, id: string, db: Db = getDb()): Promise<void> {
  await db.delete(aiAnswerQuestions).where(and(eq(aiAnswerQuestions.customerId, customerId), eq(aiAnswerQuestions.id, id)));
}

/** 古くなったお客様の情報を消す。 */
export async function purgeAnswers(limits: { historyBefore: Date; today: string; questionsBefore: Date }, now = new Date(), db: Db = getDb()): Promise<void> {
  await db.delete(aiAnswerQuestions).where(lt(aiAnswerQuestions.createdAt, limits.questionsBefore));
  await db
    .delete(aiAnswerSessions)
    .where(and(lt(aiAnswerSessions.day, limits.today), lt(aiAnswerSessions.updatedAt, limits.historyBefore), or(isNull(aiAnswerSessions.pausedUntil), lt(aiAnswerSessions.pausedUntil, now))));
  await db
    .update(aiAnswerSessions)
    .set({ history: [] })
    .where(and(lt(aiAnswerSessions.updatedAt, limits.historyBefore), sql`${aiAnswerSessions.history} <> '[]'::jsonb`));
}
