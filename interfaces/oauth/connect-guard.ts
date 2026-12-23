import type { Express, NextFunction, Request, Response } from "express";
import { findCustomerById } from "../../core/db/repositories/customers.js";
import { log } from "../../core/telemetry/logger.js";
import { generateTraceId } from "../../core/telemetry/trace.js";
import { resolveSession } from "../dashboard-api/auth-service.js";
import { readSessionCookie } from "../dashboard-api/session.js";
import { callbackUrlOnHost, redirectToConnections, returnHostOf, verifyState } from "./oauth-flow.js";

/**
 * SNS連携の本人確認（specs/customer-access.md §2）。全プラットフォームの start / callback より前に mount する。
 * - start: ダッシュボードにログイン中の顧客本人だけが始められる。
 * - callback: state の顧客とログイン中の顧客が一致する時だけ先へ進める。他人が始めた連携のURLを
 *   踏まされて、自分のSNSが他人の顧客につながるのを防ぐ。
 */
export type SessionCustomerResolver = (req: Request) => Promise<string | undefined>;

const defaultResolver: SessionCustomerResolver = async (req) => {
  const sessionId = readSessionCookie(req);
  const user = sessionId ? await resolveSession(sessionId) : undefined;
  return user ? (await findCustomerById(user.customerId))?.slug : undefined;
};

export const LOGIN_REQUIRED_PATH = "/login?reason=connect";

export function mountConnectGuard(app: Express, resolveCustomer: SessionCustomerResolver = defaultResolver): void {
  app.get("/oauth/:platform/start", guarded(resolveCustomer, (req, res, next, slug) => {
    if (req.query.customer === undefined) {
      res.redirect(`${req.path}?customer=${encodeURIComponent(slug)}`);
      return;
    }
    if (req.query.customer !== slug) return refuse(req, res, returnHostOf(req));
    next();
  }));

  const callbackGuard = guarded(resolveCustomer, (req, res, next, slug) => {
    const verified = verifyState(String(req.query.state ?? ""));
    if (verified && verified.customer !== slug) return refuse(req, res, verified.returnHost);
    next();
  });
  app.get("/oauth/:platform/callback", (req, res, next) => {
    const verified = verifyState(String(req.query.state ?? ""));
    // stateが不正・期限切れなら何も保存されないので、各プラットフォームの既存のエラー表示に任せる。
    if (!verified) return next();
    // セッションCookieはホストごと。開始したホストに戻してから確認する。
    const target = verified.returnHost && verified.returnHost !== req.get("host")
      ? callbackUrlOnHost(req.originalUrl, verified.returnHost)
      : undefined;
    if (target) return res.redirect(target);
    return callbackGuard(req, res, next);
  });
}

type GuardedHandler = (req: Request, res: Response, next: NextFunction, customerSlug: string) => void;

function guarded(resolveCustomer: SessionCustomerResolver, handler: GuardedHandler) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    let slug: string | undefined;
    try {
      slug = await resolveCustomer(req);
    } catch (err) {
      // 本人確認ができない時は連携を進めない（fail closed）。
      await log({
        trace_id: generateTraceId(),
        phase: "oauth_connect_guard_failed",
        error_code: "UPSTREAM_DOWN",
        message: `${err instanceof Error ? err.message : String(err)} / hint: DATABASE_URL とPostgresの稼働を確認してください`,
      });
      res.status(503).send("ログイン状態を確認できませんでした。時間をおいてもう一度お試しください");
      return;
    }
    if (!slug) {
      res.redirect(LOGIN_REQUIRED_PATH);
      return;
    }
    handler(req, res, next, slug);
  };
}

function refuse(req: Request, res: Response, returnHost: string | undefined): void {
  redirectToConnections(
    res,
    {
      ok: false,
      platform: req.params.platform.replaceAll("-", "_"),
      message: "ログイン中のアカウントとは別のお客様の連携です。この画面の「連携する」からやり直してください",
    },
    returnHost,
  );
}
