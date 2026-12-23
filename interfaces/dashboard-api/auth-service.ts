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
import { hashPassword, verifyPassword } from "../../core/security/password.js";

export interface AuthResult {
  sessionId: string;
  user: Pick<DashboardUserRecord, "id" | "email" | "customerId">;
}

export class AuthError extends Error {
  constructor(
    public readonly code: "INVITE_INVALID" | "INVITE_REQUIRED" | "EMAIL_TAKEN" | "INVALID_CREDENTIALS",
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

  await touchLastLogin(user.id);
  const session = await createDashboardSession({ dashboardUserId: user.id });
  return { sessionId: session.id, user };
}

/**
 * §specs/dashboard-google-login.md: google_id一致→email一致(アカウント統合)→
 * 有効な招待があれば新規作成、の優先順で処理する。
 */
export async function loginOrRegisterWithGoogle(input: {
  googleId: string;
  email: string;
  inviteTokenHash: string | undefined;
}): Promise<AuthResult> {
  const byGoogleId = await findDashboardUserByGoogleId(input.googleId);
  if (byGoogleId) {
    await touchLastLogin(byGoogleId.id);
    const session = await createDashboardSession({ dashboardUserId: byGoogleId.id });
    return { sessionId: session.id, user: byGoogleId };
  }

  const byEmail = await findDashboardUserByEmail(input.email);
  if (byEmail) {
    await linkGoogleId(byEmail.id, input.googleId);
    await touchLastLogin(byEmail.id);
    const session = await createDashboardSession({ dashboardUserId: byEmail.id });
    return { sessionId: session.id, user: byEmail };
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
  return findDashboardUserById(session.dashboardUserId);
}
