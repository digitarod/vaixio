import * as repo from "../../core/db/repositories/ai-answer.js";
import { dayOf } from "../../core/domain/reservation.js";
import { loadCustomerConfig } from "../../core/registry/customer-config.js";
import type { Router } from "../../core/router/index.js";
import { log } from "../../core/telemetry/logger.js";
import { HISTORY_MS } from "../answer/answer-flow.js";
import { staffSourceStale } from "../answer/answer-messages.js";
import { answerAvailable } from "../answer/answer-service.js";
import { syncSources } from "../answer/answer-sources.js";
import { notifyStaff, reservationContext } from "../reservation/reservation-service.js";

/** 自動応答の資料の読み直しと、古いお客様の情報の削除（specs/line-ai-answer.md §2・§10）。 */
const INTERVAL_MS = 10 * 60 * 1000;
const STALE_MS = 24 * 60 * 60 * 1000;
const QUESTIONS_MS = 30 * 24 * 60 * 60 * 1000;

export function startAnswerJob(router: Router): NodeJS.Timeout | undefined {
  if (!process.env.DATABASE_URL) return undefined;
  let running = false;
  const run = async (): Promise<void> => {
    if (running) return;
    running = true;
    try {
      await runAnswerJob(router);
    } catch (err) {
      await logFailure(err);
    } finally {
      running = false;
    }
  };
  void run();
  return setInterval(() => void run(), INTERVAL_MS);
}

export async function runAnswerJob(router: Router, now = new Date()): Promise<void> {
  await repo.purgeAnswers({ historyBefore: new Date(now.getTime() - HISTORY_MS), today: dayOf(now), questionsBefore: new Date(now.getTime() - QUESTIONS_MS) }, now);
  for (const shop of await repo.listAnswerSourceShops()) {
    try {
      const config = await loadCustomerConfig(shop.slug);
      if (!config || !answerAvailable(config.allowed_tools)) continue;
      const ctx = reservationContext(router, shop.slug, shop.customerId);
      await syncSources(ctx, now);
      if (!(await repo.findAnswerSettings(shop.customerId))?.enabled) continue;
      for (const source of await repo.listAnswerSources(shop.customerId)) {
        if (source.error && (await repo.claimSourceAlert(source.id, new Date(now.getTime() - STALE_MS), now))) {
          await notifyStaff(ctx, staffSourceStale(source.name, source.error));
        }
      }
    } catch (err) {
      await logFailure(err, shop.slug);
    }
  }
}

async function logFailure(err: unknown, customer?: string): Promise<void> {
  const message = err instanceof Error ? err.message : String(err);
  await log({ trace_id: "answer_job", customer, phase: "answer_job_failed", error_code: "UNKNOWN", message: `${message} / hint: Postgresの稼働とマイグレーションの適用を確認してください` });
}
