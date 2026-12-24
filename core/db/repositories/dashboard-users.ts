import { eq } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { getDb } from "../client.js";
import * as schema from "../schema.js";

const { dashboardUsers } = schema;

export interface DashboardUserRecord {
  id: string;
  customerId: string;
  email: string;
  passwordHash: string | null;
  googleId: string | null;
  isAdmin: boolean;
  emailVerifiedAt: Date | null;
  lastLoginAt: Date | null;
}

export async function createDashboardUser(
  input: { customerId: string; email: string; passwordHash?: string; googleId?: string },
  db: NodePgDatabase<typeof schema> = getDb(),
): Promise<DashboardUserRecord> {
  const [row] = await db.insert(dashboardUsers).values(input).returning();
  return row;
}

export async function findDashboardUserByEmail(
  email: string,
  db: NodePgDatabase<typeof schema> = getDb(),
): Promise<DashboardUserRecord | undefined> {
  const [row] = await db.select().from(dashboardUsers).where(eq(dashboardUsers.email, email)).limit(1);
  return row;
}

export async function findDashboardUserById(
  id: string,
  db: NodePgDatabase<typeof schema> = getDb(),
): Promise<DashboardUserRecord | undefined> {
  const [row] = await db.select().from(dashboardUsers).where(eq(dashboardUsers.id, id)).limit(1);
  return row;
}

export async function findDashboardUserByGoogleId(
  googleId: string,
  db: NodePgDatabase<typeof schema> = getDb(),
): Promise<DashboardUserRecord | undefined> {
  const [row] = await db.select().from(dashboardUsers).where(eq(dashboardUsers.googleId, googleId)).limit(1);
  return row;
}

export async function linkGoogleId(
  id: string,
  googleId: string,
  db: NodePgDatabase<typeof schema> = getDb(),
): Promise<void> {
  await db.update(dashboardUsers).set({ googleId }).where(eq(dashboardUsers.id, id));
}

/** 管理者の付け外し。該当するアカウントが無ければ false。 */
export async function setDashboardUserAdmin(
  email: string,
  isAdmin: boolean,
  db: NodePgDatabase<typeof schema> = getDb(),
): Promise<boolean> {
  const rows = await db.update(dashboardUsers).set({ isAdmin }).where(eq(dashboardUsers.email, email)).returning({ id: dashboardUsers.id });
  return rows.length > 0;
}

export async function touchLastLogin(id: string, db: NodePgDatabase<typeof schema> = getDb()): Promise<void> {
  await db.update(dashboardUsers).set({ lastLoginAt: new Date() }).where(eq(dashboardUsers.id, id));
}
