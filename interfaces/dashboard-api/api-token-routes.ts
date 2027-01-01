import type { Express, Response } from "express";
import { z } from "zod";
import { hasManagedToken } from "../../core/auth-vault/index.js";
import * as repo from "../../core/db/repositories/api-tokens.js";
import { type CustomerRecord, findCustomerById } from "../../core/db/repositories/customers.js";
import { log } from "../../core/telemetry/logger.js";
import { type AuthedRequest, requireAuth } from "./session.js";

/** ダッシュボードのAPI設定（specs/api-settings.md）。対象は常にログイン中の顧客。トークンはログに出さない。 */
const TokenBody = z.object({ name: z.string().trim().min(1).max(50) });

type Handler = (customer: CustomerRecord, req: AuthedRequest, res: Response) => Promise<void>;

export function mountDashboardApiTokens(app: Express): void {
  const route =
    (handler: Handler) =>
    async (req: unknown, res: Response): Promise<void> => {
      const authed = req as AuthedRequest;
      try {
        const customer = await findCustomerById(authed.dashboardUser.customerId);
        if (!customer) return void res.status(403).json({ error: "NOT_ALLOWED" });
        await handler(customer, authed, res);
      } catch (err) {
        await log({
          trace_id: "api_settings",
          phase: "api_settings_failed",
          error_code: "UNKNOWN",
          message: `${err instanceof Error ? err.message : String(err)} / hint: DATABASE_URL・Postgresの稼働・マイグレーションの適用を確認してください`,
        });
        res.status(503).json({ error: "API_UNAVAILABLE" });
      }
    };
  const record = (customer: CustomerRecord, req: AuthedRequest, phase: string, tokenId: string) =>
    log({ trace_id: "api_settings", customer: customer.slug, phase, message: `dashboard_user=${req.dashboardUser.id} token=${tokenId}` });

  app.get(
    "/dashboard-api/api-settings",
    requireAuth,
    route(async (customer, _req, res) => {
      res.json({
        customerId: customer.slug,
        limit: repo.MAX_API_TOKENS,
        managedToken: hasManagedToken(customer.slug),
        tokens: await repo.listApiTokens(customer.id),
      });
    }),
  );

  app.post(
    "/dashboard-api/api-settings/tokens",
    requireAuth,
    route(async (customer, req, res) => {
      const body = TokenBody.safeParse(req.body);
      if (!body.success) return void res.status(400).json({ error: "INVALID_INPUT" });
      const created = await repo.createApiToken(customer.id, body.data.name);
      if (!created) return void res.status(409).json({ error: "API_TOKEN_LIMIT" });
      await record(customer, req, "api_token_created", created.item.id);
      res.set("Cache-Control", "no-store").status(201).json(created);
    }),
  );

  app.delete(
    "/dashboard-api/api-settings/tokens/:id",
    requireAuth,
    route(async (customer, req, res) => {
      const id = z.string().uuid().safeParse(req.params.id);
      if (!id.success || !(await repo.deleteApiToken(customer.id, id.data))) return void res.status(404).json({ error: "NOT_FOUND" });
      await record(customer, req, "api_token_revoked", id.data);
      res.status(204).end();
    }),
  );
}
