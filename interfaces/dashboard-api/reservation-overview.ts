import type { Response } from "express";
import { getOAuthToken } from "../../core/auth-vault/token-store.js";
import { type CustomerRecord, findCustomerById } from "../../core/db/repositories/customers.js";
import { listLineSenders } from "../../core/db/repositories/line-settings.js";
import { countRecordFailures, findReservationNotion } from "../../core/db/repositories/reservation-notion.js";
import * as repo from "../../core/db/repositories/reservations.js";
import { DEFAULT_RESERVATION_OPTIONS } from "../../core/domain/reservation.js";
import { loadCustomerConfig } from "../../core/registry/customer-config.js";
import { loadLineConnection } from "../../core/registry/line-connection.js";
import { log } from "../../core/telemetry/logger.js";
import { FAILED_TRIES, notionAvailable } from "../reservation/reservation-notion.js";
import { reservationAvailable } from "../reservation/reservation-service.js";
import type { AuthedRequest } from "./session.js";

/** LINE予約のAPIで共通の、契約の確認・エラーの返し方・画面に出す内容（specs/line-reservation.md §9）。 */
export class ReservationError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly detail?: string,
  ) {
    super(code);
  }
}

export interface Shop {
  customer: CustomerRecord;
  /** Notion連携が契約に含まれるか */
  notion: boolean;
}

/** 対象は常にログイン中のお店。 */
export const reservationRoute =
  (handler: (shop: Shop, req: AuthedRequest, res: Response) => Promise<void>) =>
  async (req: unknown, res: Response): Promise<void> => {
    const authed = req as AuthedRequest;
    let slug: string | undefined;
    try {
      const customer = await findCustomerById(authed.dashboardUser.customerId);
      slug = customer?.slug;
      const config = slug ? await loadCustomerConfig(slug) : undefined;
      if (!customer || !config || !reservationAvailable(config.allowed_tools)) throw new ReservationError(403, "NOT_ALLOWED");
      await handler({ customer, notion: notionAvailable(config.allowed_tools) }, authed, res);
    } catch (err) {
      await sendError(err, res, slug);
    }
  };

export async function overview({ customer, notion }: Shop): Promise<Record<string, unknown>> {
  const [settings, upcoming, line, staff, calendar] = await Promise.all([
    repo.findReservationSettings(customer.id),
    repo.listUpcoming(customer.id),
    loadLineConnection(customer.slug),
    listLineSenders(customer.id),
    getOAuthToken(customer.slug, "google_calendar"),
  ]);
  return {
    lineConnected: line?.managedBy === "dashboard",
    staffCount: staff.length,
    calendarConnected: calendar !== undefined,
    enabled: settings?.enabled ?? false,
    options: settings?.options ?? DEFAULT_RESERVATION_OPTIONS,
    // LINEのユーザーIDは画面に出さない
    upcoming: upcoming.map((r) => ({ id: r.id, name: r.guestName, menu: r.menuName, startsAt: r.startsAt, endsAt: r.endsAt })),
    notion: notion ? await notionOverview(customer) : null,
  };
}

async function notionOverview(customer: CustomerRecord): Promise<Record<string, unknown>> {
  const [token, config] = await Promise.all([getOAuthToken(customer.slug, "notion"), findReservationNotion(customer.id)]);
  return {
    connected: token !== undefined,
    record: config?.record ?? null,
    recordFailures: config?.record ? await countRecordFailures(customer.id, FAILED_TRIES) : 0,
    menus: config?.menus ?? null,
    menusSyncedAt: config?.menusSyncedAt ?? null,
    menusError: config?.menusError ?? null,
  };
}

async function sendError(err: unknown, res: Response, customer?: string): Promise<void> {
  if (err instanceof ReservationError) {
    res.status(err.status).json({ error: err.code, ...(err.detail ? { message: err.detail } : {}) });
    return;
  }
  const message = err instanceof Error ? err.message : String(err);
  await log({ trace_id: "reservation_settings", customer, phase: "reservation_settings_failed", error_code: "UNKNOWN", message: `${message} / hint: DATABASE_URL とマイグレーションの適用を確認してください` });
  res.status(503).json({ error: "RESERVATION_UNAVAILABLE" });
}
