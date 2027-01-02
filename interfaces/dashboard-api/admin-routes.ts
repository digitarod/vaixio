import type { Express, Response } from "express";
import { z } from "zod";
import { listOAuthTokens } from "../../core/auth-vault/token-store.js";
import { type CustomerRecord, findCustomerById } from "../../core/db/repositories/customers.js";
import { createDashboardInvite, deleteUnusedInvite } from "../../core/db/repositories/dashboard-invites.js";
import { listMonth } from "../../core/db/repositories/ai-usage.js";
import * as managed from "../../core/db/repositories/managed-customers.js";
import { dayOf } from "../../core/domain/reservation.js";
import { CustomerFeature } from "../../core/domain/schemas.js";
import { generateCustomerId } from "../../core/registry/customer-id.js";
import { log } from "../../core/telemetry/logger.js";
import { USAGE } from "../answer/answer-service.js";
import { type AuthedRequest, requireAdmin, requireAuth } from "./session.js";

/** 管理者画面のAPI（specs/admin-console.md §6）。お店になり代わる操作やトークンの閲覧は置かない。 */
const ERRORS = {
  INVALID_INPUT: 400,
  NOT_FOUND: 404,
  MANAGED_BY_CONFIG: 409,
  CUSTOMER_SUSPENDED: 409,
  OWN_CUSTOMER: 409,
} as const;

class AdminError extends Error {
  constructor(readonly code: keyof typeof ERRORS) {
    super(code);
  }
}

const CustomerBody = z.object({
  name: z.string().trim().min(1).max(100),
  features: z
    .array(CustomerFeature)
    .min(1)
    .transform((v) => [...new Set(v)])
    .refine((v) => !v.includes("line") || v.includes("instagram") || v.includes("google_business_profile") || v.includes("reservation") || v.includes("ai_answer")),
});

export function mountDashboardAdmin(app: Express): void {
  const route = (handler: (req: AuthedRequest, res: Response) => Promise<void>) => async (req: unknown, res: Response) => {
    res.setHeader("Cache-Control", "no-store");
    try {
      await handler(req as AuthedRequest, res);
    } catch (err) {
      await sendError(err, res);
    }
  };
  const guard = [requireAuth, requireAdmin];

  app.get(
    "/dashboard-api/admin/customers",
    guard,
    route(async (req, res) => {
      const [customers, tokens, answers] = await Promise.all([managed.listCustomersForAdmin(), listOAuthTokens(), listMonth(dayOf(new Date()).slice(0, 7), USAGE)]);
      res.json({
        customers: customers.map((c) => ({
          id: c.id,
          slug: c.slug,
          name: c.displayName ?? c.slug,
          managedBy: c.managed ? "dashboard" : "config",
          features: c.managed?.features ?? [],
          suspended: Boolean(c.managed?.suspendedAt),
          own: c.id === req.dashboardUser.customerId,
          users: c.users,
          invites: c.invites,
          connections: tokens.filter((t) => t.customer === c.slug).map((t) => t.platform),
          lineConnected: c.lineConnected,
          answersThisMonth: answers.get(c.id) ?? 0,
        })),
      });
    }),
  );

  app.post(
    "/dashboard-api/admin/customers",
    guard,
    route(async (req, res) => {
      const { name, features } = parse(CustomerBody, req.body);
      const customer = await managed.createManagedCustomer({ slug: generateCustomerId(), displayName: name, features });
      await record(req, "admin_customer_created", customer);
      res.status(201).json({ id: customer.id });
    }),
  );

  app.patch(
    "/dashboard-api/admin/customers/:id",
    guard,
    route(async (req, res) => {
      const customer = await findEditable(req.params.id);
      const { name, features } = parse(CustomerBody, req.body);
      await managed.updateManagedCustomer(customer.id, { displayName: name, features });
      await record(req, "admin_customer_updated", customer, `features=${features.join(",")}`);
      res.status(204).end();
    }),
  );

  app.post(
    "/dashboard-api/admin/customers/:id/suspend",
    guard,
    route(async (req, res) => {
      const customer = await findEditable(req.params.id);
      if (customer.id === req.dashboardUser.customerId) throw new AdminError("OWN_CUSTOMER");
      await managed.setCustomerSuspended(customer.id, true);
      await record(req, "admin_customer_suspended", customer);
      res.status(204).end();
    }),
  );

  app.post(
    "/dashboard-api/admin/customers/:id/resume",
    guard,
    route(async (req, res) => {
      const customer = await findEditable(req.params.id);
      await managed.setCustomerSuspended(customer.id, false);
      await record(req, "admin_customer_resumed", customer);
      res.status(204).end();
    }),
  );

  app.post(
    "/dashboard-api/admin/customers/:id/invites",
    guard,
    route(async (req, res) => {
      const customer = await findCustomer(req.params.id);
      if ((await managed.findManagedCustomer(customer.id))?.suspendedAt) throw new AdminError("CUSTOMER_SUSPENDED");
      const invite = await createDashboardInvite(customer.id);
      await record(req, "admin_invite_created", customer);
      res.status(201).json(invite);
    }),
  );

  app.delete(
    "/dashboard-api/admin/invites/:id",
    guard,
    route(async (req, res) => {
      if (!(await deleteUnusedInvite(parseId(req.params.id)))) throw new AdminError("NOT_FOUND");
      await record(req, "admin_invite_deleted");
      res.status(204).end();
    }),
  );
}

async function findCustomer(id: string): Promise<CustomerRecord> {
  const customer = await findCustomerById(parseId(id));
  if (!customer) throw new AdminError("NOT_FOUND");
  return customer;
}

async function findEditable(id: string): Promise<CustomerRecord> {
  const customer = await findCustomer(id);
  if (!(await managed.findManagedCustomer(customer.id))) throw new AdminError("MANAGED_BY_CONFIG");
  return customer;
}

function parseId(id: string): string {
  const parsed = z.string().uuid().safeParse(id);
  if (!parsed.success) throw new AdminError("NOT_FOUND");
  return parsed.data;
}

function parse<S extends z.ZodTypeAny>(schema: S, body: unknown): z.output<S> {
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new AdminError("INVALID_INPUT");
  return parsed.data;
}

/** 誰が何をしたかを残す。招待トークンは残さない。 */
async function record(req: AuthedRequest, phase: string, customer?: CustomerRecord, detail = ""): Promise<void> {
  await log({ trace_id: "admin", customer: customer?.slug, phase, message: `by=${req.dashboardUser.id} ${detail}`.trim() });
}

async function sendError(err: unknown, res: Response): Promise<void> {
  if (err instanceof AdminError) {
    res.status(ERRORS[err.code]).json({ error: err.code });
    return;
  }
  const message = err instanceof Error ? err.message : String(err);
  await log({
    trace_id: "admin",
    phase: "admin_failed",
    error_code: "UNKNOWN",
    message: `${message} / hint: DATABASE_URL・Postgresの稼働・マイグレーションの適用を確認してください`,
  });
  res.status(503).json({ error: "ADMIN_UNAVAILABLE" });
}
