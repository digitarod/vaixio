import { parse, serialize } from "cookie";
import type { Request, Response } from "express";
import type { DashboardUserRecord } from "../../core/db/repositories/dashboard-users.js";
import { resolveSession } from "./auth-service.js";

/** ダッシュボードのCookieセッション（MCP/RESTのBearer認証とは別の信頼領域）の共通部品。 */
export const SESSION_COOKIE = "dashboard_session";

export interface AuthedRequest extends Request {
  dashboardUser: DashboardUserRecord;
}

export async function requireAuth(req: Request, res: Response, next: () => void): Promise<void> {
  const sessionId = readSessionCookie(req);
  const user = sessionId ? await resolveSession(sessionId) : undefined;
  if (!user) {
    res.status(401).json({ error: "unauthorized" });
    return;
  }
  (req as AuthedRequest).dashboardUser = user;
  next();
}

/** requireAuth の後に置く。管理者でない人には、APIがあること自体を知らせない（specs/admin-console.md §1）。 */
export function requireAdmin(req: Request, res: Response, next: () => void): void {
  if (!(req as AuthedRequest).dashboardUser.isAdmin) {
    res.status(404).json({ error: "NOT_FOUND" });
    return;
  }
  next();
}

export function readSessionCookie(req: Request): string | undefined {
  const header = req.header("cookie");
  if (!header) return undefined;
  return parse(header)[SESSION_COOKIE];
}

export function setSessionCookie(res: Response, sessionId: string): void {
  res.setHeader(
    "Set-Cookie",
    serialize(SESSION_COOKIE, sessionId, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: 30 * 24 * 60 * 60,
    }),
  );
}
