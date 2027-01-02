import { listNotionShops } from "../../core/db/repositories/reservation-notion.js";
import { loadCustomerConfig } from "../../core/registry/customer-config.js";
import type { Router } from "../../core/router/index.js";
import { log } from "../../core/telemetry/logger.js";
import { notionAvailable, recordReservations, syncMenus } from "../reservation/reservation-notion.js";
import { reservationContext } from "../reservation/reservation-service.js";

/** LINE予約のNotion連携（specs/line-reservation.md §7）。記録は1分おき、メニューの読み込みは10分おき。 */
const INTERVAL_MS = 60 * 1000;
const MENUS_EVERY = 10;

export function startReservationNotionJob(router: Router): NodeJS.Timeout | undefined {
  if (!process.env.DATABASE_URL) return undefined;
  let running = false;
  let count = 0;
  const run = async (): Promise<void> => {
    if (running) return;
    running = true;
    try {
      await runReservationNotion(router, count++ % MENUS_EVERY === 0);
    } catch (err) {
      await logFailure(err);
    } finally {
      running = false;
    }
  };
  void run();
  return setInterval(() => void run(), INTERVAL_MS);
}

export async function runReservationNotion(router: Router, withMenus: boolean, now = new Date()): Promise<void> {
  for (const shop of await listNotionShops()) {
    try {
      const config = await loadCustomerConfig(shop.slug);
      if (!config || !notionAvailable(config.allowed_tools)) continue;
      const ctx = reservationContext(router, shop.slug, shop.customerId);
      if (shop.menus && withMenus) await syncMenus(ctx, shop.menus, true);
      if (shop.record && shop.recordSince) await recordReservations(ctx, shop.record, shop.recordSince, now);
    } catch (err) {
      await logFailure(err, shop.slug);
    }
  }
}

async function logFailure(err: unknown, customer?: string): Promise<void> {
  const message = err instanceof Error ? err.message : String(err);
  await log({ trace_id: "reservation_notion_job", customer, phase: "reservation_notion_job_failed", error_code: "UNKNOWN", message: `${message} / hint: Postgresの稼働とマイグレーションの適用を確認してください` });
}
