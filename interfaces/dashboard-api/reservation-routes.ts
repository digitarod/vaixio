import type { Express } from "express";
import { z } from "zod";
import { getOAuthToken } from "../../core/auth-vault/token-store.js";
import { findReservationNotion } from "../../core/db/repositories/reservation-notion.js";
import * as repo from "../../core/db/repositories/reservations.js";
import { ReservationOptions } from "../../core/domain/reservation.js";
import { loadLineConnection } from "../../core/registry/line-connection.js";
import type { Router } from "../../core/router/index.js";
import { log } from "../../core/telemetry/logger.js";
import { cancel, reservationContext } from "../reservation/reservation-service.js";
import { mountReservationNotion } from "./reservation-notion-routes.js";
import { overview, ReservationError, reservationRoute, type Shop } from "./reservation-overview.js";
import { requireAuth } from "./session.js";

/** LINE予約の設定と、予約の一覧・取り消し（specs/line-reservation.md §9）。 */
const SettingsBody = z.object({ enabled: z.boolean(), options: ReservationOptions });

export function mountDashboardReservation(app: Express, router: Router): void {
  app.get(
    "/dashboard-api/reservation",
    requireAuth,
    reservationRoute(async (shop, _req, res) => void res.json(await overview(shop))),
  );

  app.put(
    "/dashboard-api/reservation",
    requireAuth,
    reservationRoute(async (shop, req, res) => {
      const parsed = SettingsBody.safeParse(req.body);
      if (!parsed.success) throw new ReservationError(400, "INVALID_INPUT");
      const { enabled } = parsed.data;
      const options = await withNotionMenus(shop, parsed.data.options);
      if (enabled) await requireReady(shop, options);
      await repo.saveReservationSettings(shop.customer.id, enabled, options);
      await log({ trace_id: "reservation_settings", customer: shop.customer.slug, phase: enabled ? "reservation_settings_on" : "reservation_settings_off" });
      res.json(await overview(shop));
    }),
  );

  app.delete(
    "/dashboard-api/reservation/bookings/:id",
    requireAuth,
    reservationRoute(async (shop, req, res) => {
      const { customer } = shop;
      const id = z.string().uuid().safeParse(req.params.id);
      if (!id.success || !(await repo.getReservation(id.data, customer.id))) throw new ReservationError(404, "NOT_FOUND");
      const result = await cancel(reservationContext(router, customer.slug, customer.id), id.data);
      if (result === "unavailable") throw new ReservationError(503, "RESERVATION_CANCEL_FAILED");
      res.json(await overview(shop));
    }),
  );

  mountReservationNotion(app, router);
}

/** Notionから読み込んでいる間は、開いたままの画面にある古いメニューで上書きしない。 */
async function withNotionMenus({ customer, notion }: Shop, options: ReservationOptions): Promise<ReservationOptions> {
  if (!notion || !(await findReservationNotion(customer.id))?.menus) return options;
  return { ...options, menus: (await repo.findReservationSettings(customer.id))?.options.menus ?? [] };
}

/** 受付を始めるのに足りないものを、1つずつ伝える。 */
async function requireReady({ customer }: Shop, options: ReservationOptions): Promise<void> {
  const need = (ok: boolean, detail: string): void => {
    if (!ok) throw new ReservationError(409, "RESERVATION_NOT_READY", detail);
  };
  need((await loadLineConnection(customer.slug))?.managedBy === "dashboard", "先に「LINE設定」で、お店のLINE公式アカウントを連携してください");
  need((await getOAuthToken(customer.slug, "google_calendar")) !== undefined, "先に「連携サービス」で、Googleカレンダーを連携してください");
  need(options.menus.some((m) => m.active), "受付中のメニューを1つ以上登録してください");
  need(options.hours.some((h) => h !== null), "営業する曜日を1つ以上選んでください");
}
