import type { Express, Response } from "express";
import { z } from "zod";
import { type CustomerRecord, findCustomerById } from "../../core/db/repositories/customers.js";
import { LineCrosspostTarget } from "../../core/domain/schemas.js";
import type { Router } from "../../core/router/index.js";
import { log } from "../../core/telemetry/logger.js";
import { generateTraceId } from "../../core/telemetry/trace.js";
import { mountLineDestinations } from "./line-destinations.js";
import { LineSettingsError, type LineSettingsErrorCode } from "./line-errors.js";
import { mountLineKeys } from "./line-keys.js";
import { setReviewNotice } from "./line-reviews.js";
import * as service from "./line-service.js";
import { type AuthedRequest, requireAuth } from "./session.js";

/** ダッシュボードのLINE設定API（specs/dashboard-line-settings.md §5）。対象は常にログイン中の顧客。 */
const LOCATION_TOOL = "google_business_profile.location.list";

// 貼り付け時に混ざる前後の空白・改行は取り除く。途中の空白・制御文字は許さない。
const ConnectionBody = z.object({
  channel_id: z.string().trim().max(20).regex(/^[0-9]+$/),
  channel_secret: z.string().trim().min(1).max(200).regex(/^[\x21-\x7e]+$/),
  switch_account: z.boolean().default(false),
  replace_webhook: z.boolean().default(false),
  keep_existing: z.boolean().default(false),
});
const NumericId = z.string().regex(/^[0-9]+$/);
const SettingsBody = z.object({
  targets: z.array(LineCrosspostTarget).min(1).transform((v) => [...new Set(v)]),
  google_location: z.object({ account_id: NumericId, location_id: NumericId, name: z.string().max(200) }).nullish(),
  confirm: z.boolean(),
});

const STATUS: Record<LineSettingsErrorCode, number> = {
  LINE_KEYS_INVALID: 400,
  LINE_WEBHOOK_UNREACHABLE: 400,
  INVALID_INPUT: 400,
  LINE_WEBHOOK_IN_USE: 409,
  LINE_ACCOUNT_DIFFERENT: 409,
  LINE_NOT_CONNECTED: 409,
  LINE_PASSWORD_WRONG: 403,
  LINE_PASSWORD_UNSET: 409,
  LINE_REVEAL_LIMIT: 429,
  LINE_FORWARD_URL_INVALID: 400,
  LINE_FORWARD_LIMIT: 409,
  LINE_FORWARD_DUPLICATE: 409,
  LINE_FORWARD_NOT_FOUND: 404,
  NOT_ALLOWED: 403,
  LINE_UNAVAILABLE: 503,
};

interface Context {
  customer: CustomerRecord;
  availability: service.Availability;
  allowedTools: string[];
}

export function mountDashboardLine(app: Express, router: Router): void {
  /** 顧客の特定・契約の確認・エラー変換をまとめる。GET（概要）以外は、機能が有効でなければ拒否する。 */
  const route =
    (handler: (ctx: Context, req: AuthedRequest, res: Response) => Promise<void>, requireAvailable = true) =>
    async (req: unknown, res: Response): Promise<void> => {
      const authed = req as AuthedRequest;
      let slug: string | undefined;
      try {
        const customer = await findCustomerById(authed.dashboardUser.customerId);
        if (!customer) throw new LineSettingsError("NOT_ALLOWED");
        slug = customer.slug;
        const allowedTools = (await router.getCatalogFor(customer.slug)).map((e) => e.definition.name);
        const availability = service.availabilityOf(allowedTools);
        if (requireAvailable && !availability.available) throw new LineSettingsError("NOT_ALLOWED");
        await handler({ customer, availability, allowedTools }, authed, res);
      } catch (err) {
        await sendError(err, res, slug);
      }
    };

  const sendOverview = async ({ customer, availability }: Context, _req: AuthedRequest, res: Response): Promise<void> => {
    res.json(await service.getLineOverview(customer, availability));
  };
  app.get("/dashboard-api/line", requireAuth, route(sendOverview, false));
  mountLineDestinations(app, route, sendOverview);
  mountLineKeys(app, route);

  app.put(
    "/dashboard-api/line/connection",
    requireAuth,
    route(async ({ customer, availability }, req, res) => {
      const body = parseBody(ConnectionBody, req.body);
      await service.connectLine(customer, {
        channelId: body.channel_id,
        channelSecret: body.channel_secret,
        switchAccount: body.switch_account,
        replaceWebhook: body.replace_webhook,
        keepExisting: body.keep_existing,
      });
      res.json(await service.getLineOverview(customer, availability));
    }),
  );

  app.delete(
    "/dashboard-api/line/connection",
    requireAuth,
    route(async ({ customer }, _req, res) => {
      await service.disconnectLine(customer);
      res.status(204).end();
    }),
  );

  app.put(
    "/dashboard-api/line/settings",
    requireAuth,
    route(async ({ customer, availability }, req, res) => {
      const body = parseBody(SettingsBody, req.body);
      await service.savePostingOptions(
        customer,
        { targets: body.targets, googleLocation: body.google_location ?? null, confirm: body.confirm },
        availability,
      );
      res.json(await service.getLineOverview(customer, availability));
    }),
  );

  app.put(
    "/dashboard-api/line/reviews",
    requireAuth,
    route(async ({ customer, availability }, req, res) => {
      const { enabled } = parseBody(z.object({ enabled: z.boolean() }), req.body);
      await setReviewNotice(customer, enabled, availability);
      res.json(await service.getLineOverview(customer, availability));
    }),
  );

  app.get(
    "/dashboard-api/line/locations",
    requireAuth,
    route(async ({ customer, allowedTools }, _req, res) => {
      if (!allowedTools.includes(LOCATION_TOOL)) throw new LineSettingsError("NOT_ALLOWED");
      const result = await router.handleToolCall({
        toolName: LOCATION_TOOL,
        args: {},
        customer: customer.slug,
        traceId: generateTraceId(),
      });
      if (!result.ok) {
        const status = result.error.code === "AUTH_EXPIRED" ? 409 : 503;
        res.status(status).json({ error: result.error.code });
        return;
      }
      res.json(result.data);
    }),
  );

  app.post(
    "/dashboard-api/line/sender-code",
    requireAuth,
    route(async ({ customer }, _req, res) => {
      res.status(201).json(await service.issueSenderCode(customer));
    }),
  );

  app.delete(
    "/dashboard-api/line/senders/:id",
    requireAuth,
    route(async ({ customer }, req, res) => {
      const id = z.string().uuid().safeParse(req.params.id);
      if (id.success) await service.removeSender(customer, id.data);
      res.status(204).end();
    }),
  );
}

/** 入力値（キー）をエラー文に含めないよう、どの項目が不正かは返さない。 */
function parseBody<S extends z.ZodTypeAny>(schema: S, body: unknown): z.output<S> {
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new LineSettingsError("INVALID_INPUT", "入力内容を確認してください");
  return parsed.data;
}

async function sendError(err: unknown, res: Response, customer?: string): Promise<void> {
  if (err instanceof LineSettingsError) {
    res.status(STATUS[err.code]).json({ error: err.code, ...(err.message !== err.code ? { message: err.message } : {}) });
    return;
  }
  const message = err instanceof Error ? err.message : String(err);
  await log({
    trace_id: "line_settings",
    customer,
    phase: "line_settings_failed",
    error_code: "UNKNOWN",
    message: `${message} / hint: DATABASE_URL・VAULT_ENCRYPTION_KEY・マイグレーションの適用を確認してください`,
  });
  res.status(503).json({ error: "LINE_UNAVAILABLE" });
}
