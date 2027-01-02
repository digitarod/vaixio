import { and, eq, like, lt, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { getDb } from "../client.js";
import * as schema from "../schema.js";

/** AIなどを使った回数（specs/line-ai-answer.md §8）。日は日本時間の YYYY-MM-DD。 */
const { aiUsage } = schema;
type Db = NodePgDatabase<typeof schema>;

/** その日の上限に達していなければ1回数えて true。同時に呼ばれても上限を超えない。 */
export async function consumeDaily(customerId: string, day: string, purpose: string, limit: number, db: Db = getDb()): Promise<boolean> {
  const rows = await db
    .insert(aiUsage)
    .values({ customerId, day, purpose, count: 1 })
    .onConflictDoUpdate({
      target: [aiUsage.customerId, aiUsage.day, aiUsage.purpose],
      set: { count: sql`${aiUsage.count} + 1` },
      setWhere: lt(aiUsage.count, limit),
    })
    .returning({ count: aiUsage.count });
  return rows.length > 0;
}

/** month は YYYY-MM。 */
export async function countMonth(customerId: string, month: string, purpose: string, db: Db = getDb()): Promise<number> {
  const [row] = await db
    .select({ total: sql<string>`coalesce(sum(${aiUsage.count}), 0)` })
    .from(aiUsage)
    .where(and(eq(aiUsage.customerId, customerId), eq(aiUsage.purpose, purpose), like(aiUsage.day, `${month}-%`)));
  return Number(row.total);
}

/** お店ごとの、その月の回数（管理者画面）。 */
export async function listMonth(month: string, purpose: string, db: Db = getDb()): Promise<Map<string, number>> {
  const rows = await db
    .select({ customerId: aiUsage.customerId, total: sql<string>`sum(${aiUsage.count})` })
    .from(aiUsage)
    .where(and(eq(aiUsage.purpose, purpose), like(aiUsage.day, `${month}-%`)))
    .groupBy(aiUsage.customerId);
  return new Map(rows.map((r) => [r.customerId, Number(r.total)]));
}

export async function countDay(customerId: string, day: string, purpose: string, db: Db = getDb()): Promise<number> {
  const [row] = await db
    .select({ count: aiUsage.count })
    .from(aiUsage)
    .where(and(eq(aiUsage.customerId, customerId), eq(aiUsage.purpose, purpose), eq(aiUsage.day, day)))
    .limit(1);
  return row?.count ?? 0;
}
