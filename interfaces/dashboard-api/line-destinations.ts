import type { Express, RequestHandler, Response } from "express";
import { z } from "zod";
import type { CustomerRecord } from "../../core/db/repositories/customers.js";
import * as repo from "../../core/db/repositories/line-destinations.js";
import { loadLineConnection } from "../../core/registry/line-connection.js";
import { log } from "../../core/telemetry/logger.js";
import { normalizeDestinationUrl, postToDestination } from "../line/forward-target.js";
import { signLineBody } from "../webhooks/line-forward.js";
import { LineSettingsError } from "./line-errors.js";
import { type AuthedRequest, requireAuth } from "./session.js";

/** LINEの通知の転送先の設定（specs/line-webhook-forwarding.md §5・§6）。URLは秘密の値を含むことがあるためログに出さない。 */
const DestinationBody = z.object({
  name: z.string().trim().min(1).max(50),
  url: z.string().trim().min(1).max(1000),
  kinds: z.array(z.enum(repo.LINE_EVENT_KINDS)).min(1).transform((v) => [...new Set(v)]),
  include_staff: z.boolean(),
  enabled: z.boolean(),
});

type Handler<C> = (ctx: C, req: AuthedRequest, res: Response) => Promise<void>;

function parseInput(body: unknown): repo.LineDestinationInput {
  const parsed = DestinationBody.safeParse(body);
  if (!parsed.success) throw new LineSettingsError("INVALID_INPUT", "入力内容を確認してください");
  const { include_staff: includeStaff, url, ...rest } = parsed.data;
  return { ...rest, includeStaff, url: requireUrl(url) };
}

function requireUrl(raw: string): string {
  const url = normalizeDestinationUrl(raw);
  if (!url) throw new LineSettingsError("LINE_FORWARD_URL_INVALID");
  return url;
}

function parseId(req: AuthedRequest): string {
  const id = z.string().uuid().safeParse(req.params.id);
  if (!id.success) throw new LineSettingsError("LINE_FORWARD_NOT_FOUND");
  return id.data;
}

/** 転送は画面で登録したキーでだけ動く。 */
async function requireDashboardConnection(customer: CustomerRecord) {
  const connection = await loadLineConnection(customer.slug);
  if (connection?.managedBy !== "dashboard") throw new LineSettingsError("LINE_NOT_CONNECTED");
  return connection;
}

export async function listDestinations(customerId: string): Promise<unknown[]> {
  return (await repo.listLineDestinations(customerId)).map(({ lastOk, lastDetail, lastAt, ...rest }) => ({
    ...rest,
    last: lastAt ? { ok: lastOk === true, detail: lastDetail ?? "", at: lastAt } : null,
  }));
}

/** 切り替え前に、元のWebhook URLを転送先にできるか確かめる（LINE側は何も変えない）。 */
export async function checkKeepable(customerId: string, endpoint: string): Promise<string> {
  const url = requireUrl(endpoint);
  const current = await repo.listLineDestinations(customerId);
  if (!current.some((d) => d.url === url) && current.length >= repo.MAX_LINE_DESTINATIONS) throw new LineSettingsError("LINE_FORWARD_LIMIT");
  return url;
}

/** 元のURLを転送先に加える。既にあれば有効に戻す。戻り値は、LINE側の変更に失敗した時の取り消し。 */
export async function keepDestination(customerId: string, url: string): Promise<() => Promise<void>> {
  const existing = (await repo.listLineDestinations(customerId)).find((d) => d.url === url);
  if (existing) {
    if (!existing.enabled) await repo.updateLineDestination(customerId, existing.id, { ...pickInput(existing), enabled: true });
    return async () => void (await repo.updateLineDestination(customerId, existing.id, pickInput(existing)));
  }
  const input = { name: new URL(url).hostname.slice(0, 50), url, kinds: [...repo.LINE_EVENT_KINDS], includeStaff: false, enabled: true };
  if ((await repo.addLineDestination(customerId, input)) === "limit") throw new LineSettingsError("LINE_FORWARD_LIMIT");
  return async () => {
    const added = (await repo.listLineDestinations(customerId)).find((d) => d.url === url);
    if (added) await repo.deleteLineDestination(customerId, added.id);
  };
}

function pickInput({ name, url, kinds, includeStaff, enabled }: repo.LineDestination): repo.LineDestinationInput {
  return { name, url, kinds, includeStaff, enabled };
}

export function mountLineDestinations<C extends { customer: CustomerRecord }>(
  app: Express,
  route: (handler: Handler<C>) => RequestHandler,
  sendOverview: Handler<C>,
): void {
  const change = (customer: CustomerRecord, phase: string) => log({ trace_id: "line_settings", customer: customer.slug, phase });

  app.post(
    "/dashboard-api/line/destinations",
    requireAuth,
    route(async (ctx, req, res) => {
      const input = parseInput(req.body);
      await requireDashboardConnection(ctx.customer);
      const result = await repo.addLineDestination(ctx.customer.id, input);
      if (result === "limit") throw new LineSettingsError("LINE_FORWARD_LIMIT");
      if (result === "duplicate") throw new LineSettingsError("LINE_FORWARD_DUPLICATE");
      await change(ctx.customer, "line_destination_added");
      res.status(201);
      await sendOverview(ctx, req, res);
    }),
  );

  app.put(
    "/dashboard-api/line/destinations/:id",
    requireAuth,
    route(async (ctx, req, res) => {
      const id = parseId(req);
      const input = parseInput(req.body);
      const result = await repo.updateLineDestination(ctx.customer.id, id, input);
      if (result === "duplicate") throw new LineSettingsError("LINE_FORWARD_DUPLICATE");
      if (result === "not_found") throw new LineSettingsError("LINE_FORWARD_NOT_FOUND");
      await change(ctx.customer, "line_destination_updated");
      await sendOverview(ctx, req, res);
    }),
  );

  app.delete(
    "/dashboard-api/line/destinations/:id",
    requireAuth,
    route(async ({ customer }, req, res) => {
      if (await repo.deleteLineDestination(customer.id, parseId(req))) await change(customer, "line_destination_removed");
      res.status(204).end();
    }),
  );

  app.post(
    "/dashboard-api/line/destinations/:id/test",
    requireAuth,
    route(async ({ customer }, req, res) => {
      const destination = await repo.findLineDestination(customer.id, parseId(req));
      if (!destination) throw new LineSettingsError("LINE_FORWARD_NOT_FOUND");
      const connection = await requireDashboardConnection(customer);
      const body = Buffer.from(JSON.stringify({ destination: "", events: [] }), "utf8");
      const { ok, detail } = await postToDestination(destination.url, body, signLineBody(body, connection.channelSecret()));
      await repo.recordLineDestinationResult(destination.id, { ok, detail });
      res.json({ ok, detail });
    }),
  );
}
