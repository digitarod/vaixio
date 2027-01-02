import { and, asc, eq, gt, isNull } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { CustomerFeature } from "../../domain/schemas.js";
import { getDb } from "../client.js";
import * as schema from "../schema.js";
import type { CustomerRecord } from "./customers.js";

const { customers, customerSettings, dashboardInvites, dashboardUsers, lineSettings } = schema;

type Db = NodePgDatabase<typeof schema>;

/** 画面で追加したお店（specs/admin-console.md §2）。customer_settings の行が真実の源。 */
export interface ManagedCustomer {
  features: CustomerFeature[];
  suspendedAt: Date | null;
}

export interface AdminCustomer extends CustomerRecord {
  createdAt: Date;
  /** 設定ファイル（customers/<ID>/config.yaml）のお店は null */
  managed: ManagedCustomer | null;
  users: Array<{ email: string; lastLoginAt: Date | null }>;
  invites: Array<{ id: string; expiresAt: Date }>;
  lineConnected: boolean;
}

/** 古いバージョンが知らない機能名は無視する（許可を増やさない側に倒す）。 */
function toManaged(row: { features: unknown; suspendedAt: Date | null }): ManagedCustomer {
  const names = Array.isArray(row.features) ? row.features : [];
  return {
    features: names.flatMap((name) => {
      const parsed = CustomerFeature.safeParse(name);
      return parsed.success ? [parsed.data] : [];
    }),
    suspendedAt: row.suspendedAt,
  };
}

export async function createManagedCustomer(
  input: { slug: string; displayName: string; features: CustomerFeature[] },
  db: Db = getDb(),
): Promise<CustomerRecord> {
  return db.transaction(async (tx) => {
    const [row] = await tx.insert(customers).values({ slug: input.slug, displayName: input.displayName }).returning();
    await tx.insert(customerSettings).values({ customerId: row.id, features: input.features });
    return row;
  });
}

export async function findManagedCustomerBySlug(
  slug: string,
  db: Db = getDb(),
): Promise<(ManagedCustomer & { displayName: string | null }) | undefined> {
  const [row] = await db
    .select({ displayName: customers.displayName, features: customerSettings.features, suspendedAt: customerSettings.suspendedAt })
    .from(customerSettings)
    .innerJoin(customers, eq(customerSettings.customerId, customers.id))
    .where(eq(customers.slug, slug))
    .limit(1);
  return row ? { displayName: row.displayName, ...toManaged(row) } : undefined;
}

/** 設定ファイルのお店は undefined。 */
export async function findManagedCustomer(customerId: string, db: Db = getDb()): Promise<ManagedCustomer | undefined> {
  const [row] = await db.select().from(customerSettings).where(eq(customerSettings.customerId, customerId)).limit(1);
  return row ? toManaged(row) : undefined;
}

export async function updateManagedCustomer(
  customerId: string,
  input: { displayName: string; features: CustomerFeature[] },
  db: Db = getDb(),
): Promise<void> {
  const now = new Date();
  await db.transaction(async (tx) => {
    const updated = await tx
      .update(customerSettings)
      .set({ features: input.features, updatedAt: now })
      .where(eq(customerSettings.customerId, customerId))
      .returning({ id: customerSettings.customerId });
    if (updated.length > 0) {
      await tx.update(customers).set({ displayName: input.displayName, updatedAt: now }).where(eq(customers.id, customerId));
    }
  });
}

/** 停止する時は、未使用の招待も使えないように消す。 */
export async function setCustomerSuspended(customerId: string, suspended: boolean, db: Db = getDb()): Promise<void> {
  const now = new Date();
  await db.transaction(async (tx) => {
    await tx
      .update(customerSettings)
      .set({ suspendedAt: suspended ? now : null, updatedAt: now })
      .where(eq(customerSettings.customerId, customerId));
    if (suspended) {
      await tx.delete(dashboardInvites).where(and(eq(dashboardInvites.customerId, customerId), isNull(dashboardInvites.usedAt)));
    }
  });
}

/** 管理者画面の一覧。トークンやキーの値は含めない。 */
export async function listCustomersForAdmin(now = new Date(), db: Db = getDb()): Promise<AdminCustomer[]> {
  const [rows, users, invites] = await Promise.all([
    db
      .select({ customer: customers, settings: customerSettings, lineSecret: lineSettings.channelSecretEnc })
      .from(customers)
      .leftJoin(customerSettings, eq(customerSettings.customerId, customers.id))
      .leftJoin(lineSettings, eq(lineSettings.customerId, customers.id))
      .orderBy(asc(customers.createdAt)),
    db
      .select({ customerId: dashboardUsers.customerId, email: dashboardUsers.email, lastLoginAt: dashboardUsers.lastLoginAt })
      .from(dashboardUsers)
      .orderBy(asc(dashboardUsers.createdAt)),
    db
      .select({ customerId: dashboardInvites.customerId, id: dashboardInvites.id, expiresAt: dashboardInvites.expiresAt })
      .from(dashboardInvites)
      .where(and(isNull(dashboardInvites.usedAt), gt(dashboardInvites.expiresAt, now)))
      .orderBy(asc(dashboardInvites.expiresAt)),
  ]);
  return rows.map(({ customer, settings, lineSecret }) => ({
    id: customer.id,
    slug: customer.slug,
    displayName: customer.displayName,
    createdAt: customer.createdAt,
    managed: settings ? toManaged(settings) : null,
    users: users.filter((u) => u.customerId === customer.id).map(({ email, lastLoginAt }) => ({ email, lastLoginAt })),
    invites: invites.filter((i) => i.customerId === customer.id).map(({ id, expiresAt }) => ({ id, expiresAt })),
    lineConnected: lineSecret !== null,
  }));
}
