import type { Express, Response } from "express";
import { z } from "zod";
import * as repo from "../../core/db/repositories/ai-answer.js";
import { findCustomerById } from "../../core/db/repositories/customers.js";
import { findReservationSettings } from "../../core/db/repositories/reservations.js";
import { AnswerOptions, AnswerSourceConfig, DEFAULT_ANSWER_OPTIONS, MAX_ANSWER_SOURCES, MAX_QUESTION_CHARS } from "../../core/domain/ai-answer.js";
import { loadCustomerConfig } from "../../core/registry/customer-config.js";
import type { Router } from "../../core/router/index.js";
import { log } from "../../core/telemetry/logger.js";
import { kindText, outgoing } from "../answer/answer-messages.js";
import { answerAvailable, ask } from "../answer/answer-service.js";
import { knowledgeOf, READABLE_COLUMNS, readSource, requireSize, SourceProblem, syncSources } from "../answer/answer-sources.js";
import { getSource, listSources, notionAvailable, NotionProblem } from "../reservation/reservation-notion.js";
import { reservationAvailable, reservationContext } from "../reservation/reservation-service.js";
import { AnswerError, type AnswerShop as Shop, overview, requireReady } from "./answer-overview.js";
import { type AuthedRequest, requireAuth } from "./session.js";

/** AIの自動応答の設定・資料・試し・引き継いだ質問（specs/line-ai-answer.md §12）。対象は常にログイン中のお店。 */
const BASE = "/dashboard-api/ai-answer";
const SettingsBody = z.object({ enabled: z.boolean(), options: AnswerOptions, forwardingChecked: z.boolean().default(false) });
const SourceBody = z.object({ config: AnswerSourceConfig });
const TryBody = z.object({ question: z.string().trim().min(1).max(MAX_QUESTION_CHARS) });
const Uuid = z.string().uuid();

export function mountDashboardAnswer(app: Express, router: Router): void {
  const route = (handler: (shop: Shop, req: AuthedRequest, res: Response) => Promise<void>) => async (req: unknown, res: Response) => {
    let slug: string | undefined;
    try {
      const customer = await findCustomerById((req as AuthedRequest).dashboardUser.customerId);
      slug = customer?.slug;
      const config = slug ? await loadCustomerConfig(slug) : undefined;
      if (!customer || !config || !answerAvailable(config.allowed_tools)) throw new AnswerError(403, "NOT_ALLOWED");
      const allowed = config.allowed_tools;
      const shop: Shop = {
        customer,
        shopName: config.display_name ?? null,
        notion: notionAvailable(allowed),
        reservation: reservationAvailable(allowed),
        ctx: reservationContext(router, customer.slug, customer.id),
      };
      await handler(shop, req as AuthedRequest, res);
    } catch (err) {
      await sendError(err, res, slug);
    }
  };
  const show = async (shop: Shop, res: Response): Promise<void> => void res.json(await overview(shop));

  app.get(BASE, requireAuth, route(async (shop, _req, res) => show(shop, res)));

  app.put(
    BASE,
    requireAuth,
    route(async (shop, req, res) => {
      const { enabled, options, forwardingChecked } = parse(SettingsBody, req.body);
      const knowledge = knowledgeOf(options, await repo.listAnswerSources(shop.customer.id));
      requireSize(knowledge);
      const wasEnabled = (await repo.findAnswerSettings(shop.customer.id))?.enabled ?? false;
      if (enabled) await requireReady(shop, knowledge, forwardingChecked || wasEnabled);
      await repo.saveAnswerSettings(shop.customer.id, enabled, options);
      await log({ trace_id: "answer_settings", customer: shop.customer.slug, phase: enabled ? "answer_settings_on" : "answer_settings_off" });
      await show(shop, res);
    }),
  );

  app.post(
    `${BASE}/sources`,
    requireAuth,
    route(async (shop, req, res) => {
      const { config } = parse(SourceBody, req.body);
      if (config.kind === "notion" && !shop.notion) throw new AnswerError(403, "NOT_ALLOWED");
      const { id } = shop.customer;
      const added = await readSource(shop.ctx, config);
      const qa = (await repo.findAnswerSettings(id))?.options.qa ?? [];
      requireSize(knowledgeOf({ qa }, [...(await repo.listAnswerSources(id)), added]));
      if (!(await repo.addAnswerSource(id, { config, ...added }))) throw new AnswerError(409, "ANSWER_PROBLEM", `読み込む資料は${MAX_ANSWER_SOURCES}つまでです。使っていないものを外してください`);
      await show(shop, res);
    }),
  );

  app.post(
    `${BASE}/sources/sync`,
    requireAuth,
    route(async (shop, _req, res) => {
      await syncSources(shop.ctx);
      await show(shop, res);
    }),
  );

  app.delete(
    `${BASE}/sources/:id`,
    requireAuth,
    route(async (shop, req, res) => {
      await repo.deleteAnswerSource(shop.customer.id, parse(Uuid, req.params.id));
      await show(shop, res);
    }),
  );

  app.post(
    `${BASE}/try`,
    requireAuth,
    route(async (shop, req, res) => {
      const { question } = parse(TryBody, req.body);
      const options = (await repo.findAnswerSettings(shop.customer.id))?.options ?? DEFAULT_ANSWER_OPTIONS;
      const asked = await ask(shop.ctx, { question, history: [], options, shopName: shop.shopName, now: new Date() });
      if (asked.status === "limited") throw new AnswerError(429, "ANSWER_LIMIT");
      if (asked.status === "failed") throw new AnswerError(503, "ANSWER_FAILED");
      const booking = shop.reservation && ((await findReservationSettings(shop.customer.id))?.enabled ?? false);
      res.json({ kind: asked.result.kind, kindText: kindText(asked.result), message: outgoing(asked.result, booking, true)?.message ?? null });
    }),
  );

  app.delete(
    `${BASE}/questions/:id`,
    requireAuth,
    route(async (shop, req, res) => {
      await repo.deleteUnanswered(shop.customer.id, parse(Uuid, req.params.id));
      await show(shop, res);
    }),
  );

  app.post(
    `${BASE}/resume`,
    requireAuth,
    route(async (shop, _req, res) => {
      await repo.resumeAnswers(shop.customer.id);
      await show(shop, res);
    }),
  );

  app.get(
    `${BASE}/notion/sources`,
    requireAuth,
    route(async (shop, _req, res) => {
      if (!shop.notion) throw new AnswerError(403, "NOT_ALLOWED");
      res.json({ sources: await listSources(shop.ctx) });
    }),
  );

  app.get(
    `${BASE}/notion/sources/:id`,
    requireAuth,
    route(async (shop, req, res) => {
      if (!shop.notion) throw new AnswerError(403, "NOT_ALLOWED");
      const source = await getSource(shop.ctx, parse(z.string().regex(/^[0-9a-f-]{32,36}$/i), req.params.id));
      res.json({ id: source.id, name: source.name, columns: source.columns.filter((c) => READABLE_COLUMNS.includes(c.type)).map(({ id, name }) => ({ id, name })) });
    }),
  );
}

function parse<T extends z.ZodTypeAny>(schema: T, value: unknown): z.output<T> {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new AnswerError(400, "INVALID_INPUT");
  return parsed.data;
}

async function sendError(err: unknown, res: Response, customer?: string): Promise<void> {
  if (err instanceof SourceProblem || err instanceof NotionProblem) return void res.status(409).json({ error: "ANSWER_PROBLEM", message: err.message });
  if (err instanceof AnswerError) return void res.status(err.status).json({ error: err.code, ...(err.detail ? { message: err.detail } : {}) });
  const message = err instanceof Error ? err.message : String(err);
  await log({ trace_id: "answer_settings", customer, phase: "answer_settings_failed", error_code: "UNKNOWN", message: `${message} / hint: DATABASE_URL とマイグレーションの適用を確認してください` });
  res.status(503).json({ error: "ANSWER_UNAVAILABLE" });
}
