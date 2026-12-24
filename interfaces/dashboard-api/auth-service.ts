import { findInviteCustomer, hashInviteToken, redeemDashboardInvite } from "../../core/db/repositories/dashboard-invites.js";
import { createDashboardSession, deleteSession, findValidSession } from "../../core/db/repositories/dashboard-sessions.js";
import {
  findDashboardUserByEmail,
  findDashboardUserByGoogleId,
  findDashboardUserById,
  linkGoogleId,
  touchLastLogin,
  type DashboardUserRecord,
} from "../../core/db/repositories/dashboard-users.js";
import { findManagedCustomer } from "../../core/db/repositories/managed-customers.js";
import { hashPassword, verifyPassword } from "../../core/security/password.js";

export interface AuthResult {
  sessionId: string;
  user: Pick<DashboardUserRecord, "id" | "email" | "customerId">;
}

export class AuthError extends Error {
  constructor(
    public readonly code: "INVITE_INVALID" | "INVITE_REQUIRED" | "EMAIL_TAKEN" | "INVALID_CREDENTIALS" | "CUSTOMER_SUSPENDED" | "EMAIL_UNVERIFIED",
    message: string,
  ) {
    super(message);
  }
}

/** 招待元の店名（登録画面の表示用）。招待は消費しない。 */
export async function resolveInviteCustomerName(inviteToken: string): Promise<string> {
  const customer = await findInviteCustomer(hashInviteToken(inviteToken));
  if (!customer) throw new AuthError("INVITE_INVALID", "invite is unknown, expired or already used");
  return customer.displayName ?? customer.slug;
}

/** 登録は招待制（specs/customer-access.md §1）。顧客IDを知っているだけでは登録できない。 */
export async function registerDashboardUser(input: {
  inviteToken: string;
  email: string;
  password: string;
}): Promise<AuthResult> {
  // 無効な招待で重いパスワードハッシュ計算をさせないよう、先に確認する（消費は下のトランザクション）。
  await resolveInviteCustomerName(input.inviteToken);
  return createAccountFromInvite({
    tokenHash: hashInviteToken(input.inviteToken),
    email: input.email,
    passwordHash: await hashPassword(input.password),
  });
}

async function createAccountFromInvite(input: Parameters<typeof redeemDashboardInvite>[0]): Promise<AuthResult> {
  const redeemed = await redeemDashboardInvite(input);
  if (!redeemed.ok) throw new AuthError(redeemed.reason, `registration refused: ${redeemed.reason}`);
  const session = await createDashboardSession({ dashboardUserId: redeemed.user.id });
  return { sessionId: session.id, user: redeemed.user };
}

export async function loginDashboardUser(input: { email: string; password: string }): Promise<AuthResult> {
  const user = await findDashboardUserByEmail(input.email);
  if (!user || !user.passwordHash || !(await verifyPassword(input.password, user.passwordHash))) {
    throw new AuthError("INVALID_CREDENTIALS", "email or password is incorrect");
  }
  return startSession(user);
}

/** 本人確認が済んだ既存アカウントのログイン。利用停止中のお店は拒否する（specs/admin-console.md §5）。 */
async function startSession(user: DashboardUserRecord): Promise<AuthResult> {
  if (await isSuspended(user.customerId)) throw new AuthError("CUSTOMER_SUSPENDED", "customer is suspended");
  await touchLastLogin(user.id);
  const session = await createDashboardSession({ dashboardUserId: user.id });
  return { sessionId: session.id, user };
}

async function isSuspended(customerId: string): Promise<boolean> {
  return Boolean((await findManagedCustomer(customerId))?.suspendedAt);
}

/**
 * §specs/dashboard-google-login.md: google_id一致→email一致(アカウント統合)→
 * 有効な招待があれば新規作成、の優先順で処理する。
 */
export async function loginOrRegisterWithGoogle(input: {
  googleId: string;
  email: string;
  /** Googleが確認済みと返したか。未確認のメールでは統合も新規作成もしない。 */
  emailVerified: boolean;
  inviteTokenHash: string | undefined;
}): Promise<AuthResult> {
  const byGoogleId = await findDashboardUserByGoogleId(input.googleId);
  if (byGoogleId) return startSession(byGoogleId);
  if (!input.emailVerified) throw new AuthError("EMAIL_UNVERIFIED", "google account email is not verified");

  const byEmail = await findDashboardUserByEmail(input.email);
  if (byEmail) {
    await linkGoogleId(byEmail.id, input.googleId);
    return startSession(byEmail);
  }

  if (!input.inviteTokenHash) {
    throw new AuthError("INVITE_REQUIRED", "no existing account for this Google account and no invite provided");
  }
  return createAccountFromInvite({ tokenHash: input.inviteTokenHash, email: input.email, googleId: input.googleId });
}

export async function logoutDashboardUser(sessionId: string): Promise<void> {
  await deleteSession(sessionId);
}

export async function resolveSession(sessionId: string): Promise<DashboardUserRecord | undefined> {
  const session = await findValidSession(sessionId);
  if (!session) return undefined;
  const user = await findDashboardUserById(session.dashboardUserId);
  return user && !(await isSuspended(user.customerId)) ? user : undefined;
}
