import { createHash, randomBytes } from "node:crypto";
import { and, asc, eq, isNull, lt, or } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { getDb } from "../client.js";
import * as schema from "../schema.js";

const { apiTokens, customers } = schema;

type Db = NodePgDatabase<typeof schema>;

export const MAX_API_TOKENS = 10;
export const API_TOKEN_PREFIX = "vaixio_";
const TOUCH_INTERVAL_MS = 60_000;

export interface ApiTokenRecord {
  id: string;
  name: string;
  hint: string;
  createdAt: Date;
  lastUsedAt: Date | null;
}

const columns = {
  id: apiTokens.id,
  name: apiTokens.name,
  hint: apiTokens.hint,
  createdAt: apiTokens.createdAt,
  lastUsedAt: apiTokens.lastUsedAt,
};

const hashToken = (token: string): string => createHash("sha256").update(token).digest("hex");

export async function listApiTokens(customerId: string, db: Db = getDb()): Promise<ApiTokenRecord[]> {
  return db.select(columns).from(apiTokens).where(eq(apiTokens.customerId, customerId)).orderBy(asc(apiTokens.createdAt));
}

/** トークン本体を返すのはこの時だけ。上限なら undefined。同時に発行されても超えないよう、顧客の行をロックして数える。 */
export async function createApiToken(
  customerId: string,
  name: string,
  db: Db = getDb(),
): Promise<{ token: string; item: ApiTokenRecord } | undefined> {
  return db.transaction(async (tx) => {
    await tx.select({ id: customers.id }).from(customers).where(eq(customers.id, customerId)).for("update");
    const existing = await tx.select({ id: apiTokens.id }).from(apiTokens).where(eq(apiTokens.customerId, customerId));
    if (existing.length >= MAX_API_TOKENS) return undefined;
    const token = API_TOKEN_PREFIX + randomBytes(32).toString("base64url");
    const [item] = await tx
      .insert(apiTokens)
      .values({ customerId, name, tokenHash: hashToken(token), hint: token.slice(-4) })
      .returning(columns);
    return { token, item };
  });
}

export async function deleteApiToken(customerId: string, id: string, db: Db = getDb()): Promise<boolean> {
  const rows = await db
    .delete(apiTokens)
    .where(and(eq(apiTokens.customerId, customerId), eq(apiTokens.id, id)))
    .returning({ id: apiTokens.id });
  return rows.length > 0;
}

/** その顧客のトークンなら id を返す。 */
export async function findApiTokenId(slug: string, token: string, db: Db = getDb()): Promise<string | undefined> {
  const [row] = await db
    .select({ id: apiTokens.id })
    .from(apiTokens)
    .innerJoin(customers, eq(apiTokens.customerId, customers.id))
    .where(and(eq(customers.slug, slug), eq(apiTokens.tokenHash, hashToken(token))))
    .limit(1);
  return row?.id;
}

/** 最後に使った日時。呼び出しのたびに書き込まないよう、1分に1回だけ更新する。 */
export async function touchApiToken(id: string, now = new Date(), db: Db = getDb()): Promise<void> {
  const before = new Date(now.getTime() - TOUCH_INTERVAL_MS);
  await db
    .update(apiTokens)
    .set({ lastUsedAt: now })
    .where(and(eq(apiTokens.id, id), or(isNull(apiTokens.lastUsedAt), lt(apiTokens.lastUsedAt, before))));
}
