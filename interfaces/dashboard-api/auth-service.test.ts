import { afterAll, describe, expect, it } from "vitest";
import { closeDb } from "../../core/db/client.js";
import { upsertCustomer } from "../../core/db/repositories/customers.js";
import { createDashboardInvite, hashInviteToken } from "../../core/db/repositories/dashboard-invites.js";
import {
  AuthError,
  loginDashboardUser,
  loginOrRegisterWithGoogle,
  logoutDashboardUser,
  registerDashboardUser,
  resolveSession,
} from "./auth-service.js";

async function inviteFor(slug: string, now?: Date): Promise<string> {
  const customer = await upsertCustomer(slug);
  return (await createDashboardInvite(customer.id, now)).token;
}

const runIfDb = process.env.DATABASE_URL ? describe : describe.skip;

runIfDb("auth-service", () => {
  afterAll(async () => {
    await closeDb();
  });

  it("registers a user for an existing customer and returns a valid session", async () => {
    const slug = `auth-test-${Date.now()}-a`;
    const inviteToken = await inviteFor(slug);
    const email = `register-${Date.now()}@example.com`;

    const result = await registerDashboardUser({ inviteToken, email, password: "hunter2hunter2" });

    expect(result.user.email).toBe(email);
    const resolved = await resolveSession(result.sessionId);
    expect(resolved?.email).toBe(email);
  });

  it("refuses to register without a valid invite, even when the customer id is known", async () => {
    const slug = `auth-test-${Date.now()}-known`;
    await upsertCustomer(slug);
    await expect(
      registerDashboardUser({ inviteToken: slug, email: "x@example.com", password: "hunter2hunter2" }),
    ).rejects.toMatchObject({ code: "INVITE_INVALID" } satisfies Partial<AuthError>);
  });

  it("lets an invite be used only once, even when redeemed concurrently", async () => {
    const inviteToken = await inviteFor(`auth-test-${Date.now()}-once`);
    const attempts = await Promise.allSettled(
      [1, 2, 3].map((n) =>
        registerDashboardUser({ inviteToken, email: `once-${n}-${Date.now()}@example.com`, password: "hunter2hunter2" }),
      ),
    );
    expect(attempts.filter((a) => a.status === "fulfilled")).toHaveLength(1);
    for (const a of attempts) if (a.status === "rejected") expect(a.reason).toMatchObject({ code: "INVITE_INVALID" });
  });

  it("refuses an invite older than 7 days", async () => {
    const issued = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000 - 1000);
    const inviteToken = await inviteFor(`auth-test-${Date.now()}-expired`, issued);
    await expect(
      registerDashboardUser({ inviteToken, email: `late-${Date.now()}@example.com`, password: "hunter2hunter2" }),
    ).rejects.toMatchObject({ code: "INVITE_INVALID" });
  });

  it("refuses to register a duplicate email", async () => {
    const slug = `auth-test-${Date.now()}-b`;
    const inviteToken = await inviteFor(slug);
    const email = `dup-${Date.now()}@example.com`;
    await registerDashboardUser({ inviteToken, email, password: "hunter2hunter2" });

    const second = await inviteFor(slug);
    await expect(registerDashboardUser({ inviteToken: second, email, password: "different" })).rejects.toMatchObject({
      code: "EMAIL_TAKEN",
    } satisfies Partial<AuthError>);

    // 作成に失敗した招待は消費されず、別のメールで使える。
    const retry = await registerDashboardUser({ inviteToken: second, email: `re-${email}`, password: "hunter2hunter2" });
    expect(retry.user.email).toBe(`re-${email}`);
  });

  it("logs in with the correct password and rejects the wrong one", async () => {
    const slug = `auth-test-${Date.now()}-c`;
    const inviteToken = await inviteFor(slug);
    const email = `login-${Date.now()}@example.com`;
    await registerDashboardUser({ inviteToken, email, password: "correct-password" });

    const loggedIn = await loginDashboardUser({ email, password: "correct-password" });
    expect(loggedIn.user.email).toBe(email);

    await expect(loginDashboardUser({ email, password: "wrong-password" })).rejects.toMatchObject({
      code: "INVALID_CREDENTIALS",
    } satisfies Partial<AuthError>);
  });

  it("rejects login for an unknown email without leaking whether the account exists", async () => {
    await expect(loginDashboardUser({ email: "ghost@example.com", password: "anything" })).rejects.toMatchObject({
      code: "INVALID_CREDENTIALS",
    } satisfies Partial<AuthError>);
  });

  it("invalidates the session on logout", async () => {
    const slug = `auth-test-${Date.now()}-d`;
    const inviteToken = await inviteFor(slug);
    const email = `logout-${Date.now()}@example.com`;
    const { sessionId } = await registerDashboardUser({ inviteToken, email, password: "hunter2hunter2" });

    await logoutDashboardUser(sessionId);
    expect(await resolveSession(sessionId)).toBeUndefined();
  });

  describe("loginOrRegisterWithGoogle", () => {
    it("creates a new passwordless account when an invite is provided", async () => {
      const slug = `auth-test-google-${Date.now()}-a`;
      const inviteToken = await inviteFor(slug);
      const email = `google-new-${Date.now()}@example.com`;

      const result = await loginOrRegisterWithGoogle({ googleId: `g-${Date.now()}-a`, email, emailVerified: true, inviteTokenHash: hashInviteToken(inviteToken) });
      expect(result.user.email).toBe(email);
      expect(await resolveSession(result.sessionId)).toMatchObject({ email });
    });

    it("refuses a brand-new Google account with no invite", async () => {
      await expect(
        loginOrRegisterWithGoogle({ googleId: `g-${Date.now()}-b`, email: `google-none-${Date.now()}@example.com`, emailVerified: true, inviteTokenHash: undefined }),
      ).rejects.toMatchObject({ code: "INVITE_REQUIRED" } satisfies Partial<AuthError>);
    });

    it("logs an existing Google-linked account back in on a second call (matches by google_id)", async () => {
      const slug = `auth-test-google-${Date.now()}-c`;
      const inviteToken = await inviteFor(slug);
      const email = `google-repeat-${Date.now()}@example.com`;
      const googleId = `g-${Date.now()}-c`;

      const first = await loginOrRegisterWithGoogle({ googleId, email, emailVerified: true, inviteTokenHash: hashInviteToken(inviteToken) });
      const second = await loginOrRegisterWithGoogle({ googleId, email, emailVerified: true, inviteTokenHash: undefined });

      expect(second.user.id).toBe(first.user.id);
      expect(second.sessionId).not.toBe(first.sessionId);
    });

    it("does not link or create an account when Google has not verified the email", async () => {
      const inviteToken = await inviteFor(`auth-test-google-${Date.now()}-e`);
      const email = `google-unverified-${Date.now()}@example.com`;
      await registerDashboardUser({ inviteToken, email, password: "hunter2hunter2" });

      await expect(
        loginOrRegisterWithGoogle({ googleId: `g-${Date.now()}-e`, email, emailVerified: false, inviteTokenHash: undefined }),
      ).rejects.toMatchObject({ code: "EMAIL_UNVERIFIED" } satisfies Partial<AuthError>);
    });

    it("links a Google id to an existing password account with the same email instead of erroring", async () => {
      const slug = `auth-test-google-${Date.now()}-d`;
      const inviteToken = await inviteFor(slug);
      const email = `google-link-${Date.now()}@example.com`;
      const passwordAccount = await registerDashboardUser({ inviteToken, email, password: "hunter2hunter2" });

      const linked = await loginOrRegisterWithGoogle({ googleId: `g-${Date.now()}-d`, email, emailVerified: true, inviteTokenHash: undefined });
      expect(linked.user.id).toBe(passwordAccount.user.id);

      // 既存のパスワードログインも引き続き使える(アカウント統合であって置き換えではない)。
      const stillWorks = await loginDashboardUser({ email, password: "hunter2hunter2" });
      expect(stillWorks.user.id).toBe(passwordAccount.user.id);
    });
  });
});
