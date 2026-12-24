import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, isNull } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { getDb } from "../client.js";
import * as schema from "../schema.js";
import type { DashboardUserRecord } from "./dashboard-users.js";

const { customers, dashboardInvites, dashboardUsers } = schema;

const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

type Db = NodePgDatabase<typeof schema>;

/** トークン本体は保存せず、ハッシュだけをDBやOAuthのstateに載せる（specs/customer-access.md §1）。 */
export function hashInviteToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export async function createDashboardInvite(
  customerId: string,
  now = new Date(),
  db: Db = getDb(),
): Promise<{ token: string; expiresAt: Date }> {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(now.getTime() + INVITE_TTL_MS);
  await db.insert(dashboardInvites).values({ customerId, tokenHash: hashInviteToken(token), expiresAt });
  return { token, expiresAt };
}

/** 未使用の招待を取り消す。使用済み・不明なら false。 */
export async function deleteUnusedInvite(id: string, db: Db = getDb()): Promise<boolean> {
  const rows = await db
    .delete(dashboardInvites)
    .where(and(eq(dashboardInvites.id, id), isNull(dashboardInvites.usedAt)))
    .returning({ id: dashboardInvites.id });
  return rows.length > 0;
}

function usable(tokenHash: string, now: Date) {
  return and(
    eq(dashboardInvites.tokenHash, tokenHash),
    isNull(dashboardInvites.usedAt),
    gt(dashboardInvites.expiresAt, now),
  );
}

/** 有効な招待なら招待元の顧客を返す（消費しない）。 */
export async function findInviteCustomer(
  tokenHash: string,
  now = new Date(),
  db: Db = getDb(),
): Promise<{ slug: string; displayName: string | null } | undefined> {
  const [row] = await db
    .select({ slug: customers.slug, displayName: customers.displayName })
    .from(dashboardInvites)
    .innerJoin(customers, eq(dashboardInvites.customerId, customers.id))
    .where(usable(tokenHash, now))
    .limit(1);
  return row;
}

export type RedeemResult =
  | { ok: true; user: DashboardUserRecord }
  | { ok: false; reason: "INVITE_INVALID" | "EMAIL_TAKEN" };

class EmailTaken extends Error {}

/**
 * 招待の消費とアカウント作成を1トランザクションで行う。同時に使われても成功は1回だけで、
 * メール重複で作成できなかった時は招待を未使用のまま残す。
 */
export async function redeemDashboardInvite(
  input: { tokenHash: string; email: string; passwordHash?: string; googleId?: string },
  now = new Date(),
  db: Db = getDb(),
): Promise<RedeemResult> {
  const { tokenHash, ...account } = input;
  try {
    return await db.transaction(async (tx): Promise<RedeemResult> => {
      const [invite] = await tx
        .update(dashboardInvites)
        .set({ usedAt: now })
        .where(usable(tokenHash, now))
        .returning({ customerId: dashboardInvites.customerId });
      if (!invite) return { ok: false, reason: "INVITE_INVALID" };

      const [user] = await tx
        .insert(dashboardUsers)
        .values({ ...account, customerId: invite.customerId })
        .onConflictDoNothing()
        .returning();
      if (!user) throw new EmailTaken();
      return { ok: true, user };
    });
  } catch (err) {
    if (err instanceof EmailTaken) return { ok: false, reason: "EMAIL_TAKEN" };
    throw err;
  }
}
