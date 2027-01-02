import * as repo from "../../core/db/repositories/reservations.js";
import type { Router } from "../../core/router/index.js";
import { log } from "../../core/telemetry/logger.js";
import { reservationContext, settleStuck } from "../reservation/reservation-service.js";

/** LINE予約の後片付け（specs/line-reservation.md §3・§8）。途中で止まった予約の始末と、1年たったお客様の情報の削除。 */
const INTERVAL_MS = 10 * 60 * 1000;
const STUCK_MS = 5 * 60 * 1000;
const RETENTION_MS = 365 * 24 * 60 * 60 * 1000;

export function startReservationJob(router: Router): NodeJS.Timeout | undefined {
  if (!process.env.DATABASE_URL) return undefined;
  let running = false;
  const run = async (): Promise<void> => {
    if (running) return;
    running = true;
    try {
      await runReservationCleanup(router);
    } catch (err) {
      await logFailure(err);
    } finally {
      running = false;
    }
  };
  void run();
  return setInterval(() => void run(), INTERVAL_MS);
}

export async function runReservationCleanup(router: Router, now = new Date()): Promise<void> {
  await repo.purgeReservations(new Date(now.getTime() - RETENTION_MS), now);
  for (const { slug, ...reservation } of await repo.listStuck(new Date(now.getTime() - STUCK_MS))) {
    try {
      await settleStuck(reservationContext(router, slug, reservation.customerId), reservation);
    } catch (err) {
      await logFailure(err, slug);
    }
  }
}

async function logFailure(err: unknown, customer?: string): Promise<void> {
  const message = err instanceof Error ? err.message : String(err);
  await log({ trace_id: "reservation_job", customer, phase: "reservation_job_failed", error_code: "UNKNOWN", message: `${message} / hint: Postgresの稼働とマイグレーションの適用を確認してください` });
}
