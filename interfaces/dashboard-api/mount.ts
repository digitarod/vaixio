import type { Express, Response } from "express";
import { listAuditEventsForCustomer } from "../../core/db/repositories/audit.js";
import { findCustomerById } from "../../core/db/repositories/customers.js";
import { listOAuthTokens } from "../../core/auth-vault/token-store.js";
import {
  AuthError,
  loginDashboardUser,
  logoutDashboardUser,
  registerDashboardUser,
  resolveInviteCustomerName,
} from "./auth-service.js";
import { loadCustomerConfig } from "../../core/registry/customer-config.js";
import { connectablePlatforms } from "./connectable.js";
import { availabilityOf } from "./line-service.js";
import { answerAvailable } from "../answer/answer-service.js";
import { reservationAvailable } from "../reservation/reservation-service.js";
import { type AuthedRequest, readSessionCookie, requireAuth, SESSION_COOKIE, setSessionCookie } from "./session.js";

/**
 * §B: 顧客セルフサービスダッシュボードの専用バックエンド。MCP/REST用のBearerトークン
 * 認証とは完全に別の信頼領域（httpOnly Cookie + Postgres上のサーバーセッション）。
 * Instagram連携は既存の /oauth/instagram/start にリンクするだけで、ここでは再実装しない。
 */
export function mountDashboardApi(app: Express): void {
  app.post("/dashboard-api/auth/invite", async (req, res) => {
    const { invite_token } = req.body ?? {};
    if (typeof invite_token !== "string") {
      res.status(400).json({ error: "invite_token が必要です" });
      return;
    }
    try {
      res.json({ customerName: await resolveInviteCustomerName(invite_token) });
    } catch (err) {
      handleAuthError(err, res);
    }
  });

  app.post("/dashboard-api/auth/register", async (req, res) => {
    const { invite_token, email, password } = req.body ?? {};
    if (typeof invite_token !== "string" || typeof email !== "string" || typeof password !== "string") {
      res.status(400).json({ error: "invite_token, email, password が必要です" });
      return;
    }
    if (password.length < 10) {
      res.status(400).json({ error: "パスワードは10文字以上にしてください" });
      return;
    }

    try {
      const { sessionId, user } = await registerDashboardUser({ inviteToken: invite_token, email, password });
      setSessionCookie(res, sessionId);
      res.status(201).json({ email: user.email });
    } catch (err) {
      handleAuthError(err, res);
    }
  });

  app.post("/dashboard-api/auth/login", async (req, res) => {
    const { email, password } = req.body ?? {};
    if (typeof email !== "string" || typeof password !== "string") {
      res.status(400).json({ error: "email, password が必要です" });
      return;
    }

    try {
      const { sessionId, user } = await loginDashboardUser({ email, password });
      setSessionCookie(res, sessionId);
      res.json({ email: user.email });
    } catch (err) {
      handleAuthError(err, res);
    }
  });

  app.post("/dashboard-api/auth/logout", async (req, res) => {
    const sessionId = readSessionCookie(req);
    if (sessionId) await logoutDashboardUser(sessionId);
    res.clearCookie(SESSION_COOKIE);
    res.status(204).end();
  });

  app.get("/dashboard-api/me", requireAuth, async (req, res) => {
    const user = (req as AuthedRequest).dashboardUser;
    const customer = await findCustomerById(user.customerId);
    const config = customer ? await loadCustomerConfig(customer.slug) : undefined;
    const allowedTools = config?.allowed_tools ?? [];
    res.json({
      email: user.email,
      customerSlug: customer?.slug,
      customerName: customer?.displayName ?? customer?.slug,
      isAdmin: user.isAdmin,
      lineAvailable: availabilityOf(allowedTools).available,
      reservationAvailable: reservationAvailable(allowedTools),
      answerAvailable: answerAvailable(allowedTools),
      connectable: connectablePlatforms(allowedTools),
    });
  });

  app.get("/dashboard-api/connections", requireAuth, async (req, res) => {
    const user = (req as AuthedRequest).dashboardUser;
    const customer = await findCustomerById(user.customerId);
    const tokens = await listOAuthTokens();
    const mine = tokens
      .filter((t) => t.customer === customer?.slug)
      // refresh_tokenを持つ連携(Googleビジネスプロフィール・TikTok)は、短命なアクセストークンを
      // 呼び出しの都度コネクタが自動更新するため、expiresAtは連携の期限ではない(autoRefreshで区別する)
      .map((t) => ({
        platform: t.platform,
        accountId: t.accountId,
        accountName: t.accountName,
        connectedAt: t.connectedAt ?? null,
        expiresAt: t.expiresAt,
        autoRefresh: Boolean(t.refreshToken),
      }));
    res.json({ connections: mine });
  });

  app.get("/dashboard-api/audit", requireAuth, async (req, res) => {
    const user = (req as AuthedRequest).dashboardUser;
    const events = await listAuditEventsForCustomer(user.customerId, 50);
    res.json({ events });
  });
}

function handleAuthError(err: unknown, res: Response): void {
  if (err instanceof AuthError) {
    const status = err.code === "INVITE_INVALID" ? 404 : err.code === "EMAIL_TAKEN" ? 409 : err.code === "CUSTOMER_SUSPENDED" ? 403 : 401;
    res.status(status).json({ error: err.code });
    return;
  }
  res.status(500).json({ error: "internal error" });
}
