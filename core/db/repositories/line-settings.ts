import { and, asc, eq, gt } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type { LineCrosspostTarget } from "../../domain/schemas.js";
import { getDb } from "../client.js";
import * as schema from "../schema.js";

const { customers, lineDestinations, lineSettings, lineSenders } = schema;

type Db = NodePgDatabase<typeof schema>;

export interface LineGoogleLocation {
  account_id: string;
  location_id: string;
  name: string;
}

/**
 * 暗号化済みのキーの組。連携解除中は null。連携しているかどうかは channelSecretEnc の有無で決める。
 * channelId があればトークンは自動で発行し、無ければ保存した長期トークン（accessTokenEnc）を使う。
 */
export interface LineKeys {
  channelSecretEnc: string | null;
  channelId: string | null;
  accessTokenEnc: string | null;
  botName: string | null;
}

export interface LinePostingOptions {
  targets: LineCrosspostTarget[];
  googleLocation: LineGoogleLocation | null;
  confirm: boolean;
}

export interface LineSettings extends LineKeys, LinePostingOptions {
  customerId: string;
  /** 新しい口コミの通知（specs/review-reply.md §2）。null はオフ。 */
  reviewNotifySince: Date | null;
  reviewCheckedAt: Date | null;
  reviewError: string | null;
}

export interface LineSender {
  id: string;
  userId: string;
  displayName: string | null;
  createdAt: Date;
}

function toSettings(row: typeof lineSettings.$inferSelect): LineSettings {
  return {
    customerId: row.customerId,
    channelSecretEnc: row.channelSecretEnc,
    channelId: row.channelId,
    accessTokenEnc: row.accessTokenEnc,
    botName: row.botName,
    targets: row.targets as LineCrosspostTarget[],
    googleLocation: row.googleLocation as LineGoogleLocation | null,
    confirm: row.confirm,
    reviewNotifySince: row.reviewNotifySince,
    reviewCheckedAt: row.reviewCheckedAt,
    reviewError: row.reviewError,
  };
}

/** 画面のLINE設定。行が無い（＝従来の config.yaml 方式の）顧客は undefined。 */
export async function findLineSettings(slug: string, db: Db = getDb()): Promise<LineSettings | undefined> {
  const [row] = await db
    .select({ settings: lineSettings })
    .from(lineSettings)
    .innerJoin(customers, eq(lineSettings.customerId, customers.id))
    .where(eq(customers.slug, slug))
    .limit(1);
  return row ? toSettings(row.settings) : undefined;
}

/** キーを保存する。初めて保存する時だけ initial（従来設定の引き継ぎ）を使い、既存の行の投稿設定は変えない。 */
export async function saveLineKeys(
  customerId: string,
  keys: LineKeys,
  initial: LinePostingOptions = { targets: [], googleLocation: null, confirm: true },
  db: Db = getDb(),
): Promise<void> {
  await db
    .insert(lineSettings)
    .values({ customerId, ...keys, ...initial })
    .onConflictDoUpdate({ target: lineSettings.customerId, set: { ...keys, updatedAt: new Date() } });
}

/** 初回登録に失敗した時の取り消し。行を消すと従来の config.yaml 方式に戻る。 */
export async function deleteLineSettings(customerId: string, db: Db = getDb()): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.delete(lineSenders).where(eq(lineSenders.customerId, customerId));
    await tx.delete(lineDestinations).where(eq(lineDestinations.customerId, customerId));
    await tx.delete(lineSettings).where(eq(lineSettings.customerId, customerId));
  });
}

/** 連携解除。行は残す（config.yaml の設定に戻さないため）。 */
export async function disconnectLine(customerId: string, db: Db = getDb()): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.delete(lineSenders).where(eq(lineSenders.customerId, customerId));
    await tx.delete(lineDestinations).where(eq(lineDestinations.customerId, customerId));
    await tx
      .update(lineSettings)
      .set({
        channelSecretEnc: null,
        channelId: null,
        accessTokenEnc: null,
        botName: null,
        senderCodeHash: null,
        senderCodeExpiresAt: null,
        reviewNotifySince: null,
        reviewCheckedAt: null,
        reviewError: null,
        updatedAt: new Date(),
      })
      .where(eq(lineSettings.customerId, customerId));
  });
}

export async function updateLinePostingOptions(
  customerId: string,
  options: LinePostingOptions,
  db: Db = getDb(),
): Promise<void> {
  await db.update(lineSettings).set({ ...options, updatedAt: new Date() }).where(eq(lineSettings.customerId, customerId));
}

export async function setLineSenderCode(customerId: string, codeHash: string, expiresAt: Date, db: Db = getDb()): Promise<void> {
  await db
    .update(lineSettings)
    .set({ senderCodeHash: codeHash, senderCodeExpiresAt: expiresAt, updatedAt: new Date() })
    .where(eq(lineSettings.customerId, customerId));
}

/** 登録コードの消費と送信者の登録を1トランザクションで行う。同時に使われても成功は1回だけ。 */
export async function redeemLineSenderCode(
  customerId: string,
  codeHash: string,
  userId: string,
  now = new Date(),
  db: Db = getDb(),
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const used = await tx
      .update(lineSettings)
      .set({ senderCodeHash: null, senderCodeExpiresAt: null, updatedAt: now })
      .where(
        and(
          eq(lineSettings.customerId, customerId),
          eq(lineSettings.senderCodeHash, codeHash),
          gt(lineSettings.senderCodeExpiresAt, now),
        ),
      )
      .returning({ customerId: lineSettings.customerId });
    if (used.length === 0) return false;
    await tx.insert(lineSenders).values({ customerId, userId }).onConflictDoNothing();
    return true;
  });
}

export async function upsertLineSender(
  customerId: string,
  userId: string,
  displayName: string | null,
  db: Db = getDb(),
): Promise<void> {
  await db
    .insert(lineSenders)
    .values({ customerId, userId, displayName })
    .onConflictDoUpdate({ target: [lineSenders.customerId, lineSenders.userId], set: { displayName } });
}

/** 登録済みの送信者の表示名だけを更新する（途中で外されていたら何もしない）。 */
export async function setLineSenderName(customerId: string, userId: string, displayName: string, db: Db = getDb()): Promise<void> {
  await db
    .update(lineSenders)
    .set({ displayName })
    .where(and(eq(lineSenders.customerId, customerId), eq(lineSenders.userId, userId)));
}

export async function listLineSenders(customerId: string, db: Db = getDb()): Promise<LineSender[]> {
  return db
    .select({
      id: lineSenders.id,
      userId: lineSenders.userId,
      displayName: lineSenders.displayName,
      createdAt: lineSenders.createdAt,
    })
    .from(lineSenders)
    .where(eq(lineSenders.customerId, customerId))
    .orderBy(asc(lineSenders.createdAt));
}

/** 自分の顧客の送信者だけを外せる。 */
export async function deleteLineSender(customerId: string, id: string, db: Db = getDb()): Promise<boolean> {
  const rows = await db
    .delete(lineSenders)
    .where(and(eq(lineSenders.customerId, customerId), eq(lineSenders.id, id)))
    .returning({ id: lineSenders.id });
  return rows.length > 0;
}
