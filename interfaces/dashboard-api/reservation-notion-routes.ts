import type { Express, Response } from "express";
import { z } from "zod";
import * as repo from "../../core/db/repositories/reservation-notion.js";
import { NotionMenuConfig, NotionRecordConfig } from "../../core/domain/reservation-notion.js";
import type { Router } from "../../core/router/index.js";
import { log } from "../../core/telemetry/logger.js";
import { checkMenuConfig, checkRecordConfig, getSource, listSources, NotionProblem, syncMenus } from "../reservation/reservation-notion.js";
import { type ReservationContext, reservationContext } from "../reservation/reservation-service.js";
import { overview, ReservationError, reservationRoute, type Shop } from "./reservation-overview.js";
import { type AuthedRequest, requireAuth } from "./session.js";

/** LINE予約の、Notionの表と列の対応づけ（specs/line-reservation.md §7）。config が null なら使うのをやめる。 */
const RecordBody = z.object({ config: NotionRecordConfig.omit({ sourceName: true }).nullable() });
const MenuBody = z.object({ config: NotionMenuConfig.omit({ sourceName: true }).nullable() });
const SourceId = z.string().regex(/^[0-9a-f-]{32,36}$/i);
const BASE = "/dashboard-api/reservation/notion";

export function mountReservationNotion(app: Express, router: Router): void {
  const route = (handler: (shop: Shop, ctx: ReservationContext, req: AuthedRequest, res: Response) => Promise<void>) =>
    reservationRoute(async (shop, req, res) => {
      if (!shop.notion) throw new ReservationError(403, "NOT_ALLOWED");
      try {
        await handler(shop, reservationContext(router, shop.customer.slug, shop.customer.id), req, res);
      } catch (err) {
        if (err instanceof NotionProblem) throw new ReservationError(409, "RESERVATION_NOTION", err.message);
        throw err;
      }
    });

  app.get(
    `${BASE}/sources`,
    requireAuth,
    route(async (_shop, ctx, _req, res) => void res.json({ sources: await listSources(ctx) })),
  );

  app.get(
    `${BASE}/sources/:id`,
    requireAuth,
    route(async (_shop, ctx, req, res) => {
      const id = SourceId.safeParse(req.params.id);
      if (!id.success) throw new ReservationError(400, "INVALID_INPUT");
      res.json(await getSource(ctx, id.data));
    }),
  );

  app.put(
    `${BASE}/record`,
    requireAuth,
    route(async (shop, ctx, req, res) => {
      const body = RecordBody.safeParse(req.body);
      if (!body.success) throw new ReservationError(400, "INVALID_INPUT");
      const config = body.data.config && (await checkRecordConfig(ctx, { ...body.data.config, sourceName: "" }));
      await repo.saveRecordConfig(shop.customer.id, config);
      await logChange(shop, config ? "reservation_notion_record_on" : "reservation_notion_record_off");
      res.json(await overview(shop));
    }),
  );

  app.put(
    `${BASE}/menus`,
    requireAuth,
    route(async (shop, ctx, req, res) => {
      const body = MenuBody.safeParse(req.body);
      if (!body.success) throw new ReservationError(400, "INVALID_INPUT");
      const config = body.data.config && (await checkMenuConfig(ctx, { ...body.data.config, sourceName: "" }));
      await repo.saveMenuConfig(shop.customer.id, config);
      if (config) await syncMenus(ctx, config);
      await logChange(shop, config ? "reservation_notion_menus_on" : "reservation_notion_menus_off");
      res.json(await overview(shop));
    }),
  );

  app.post(
    `${BASE}/menus/sync`,
    requireAuth,
    route(async (shop, ctx, _req, res) => {
      const config = (await repo.findReservationNotion(shop.customer.id))?.menus;
      if (!config) throw new ReservationError(404, "NOT_FOUND");
      await syncMenus(ctx, config);
      res.json(await overview(shop));
    }),
  );
}

const logChange = (shop: Shop, phase: string): Promise<void> => log({ trace_id: "reservation_settings", customer: shop.customer.slug, phase });
