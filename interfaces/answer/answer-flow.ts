import * as repo from "../../core/db/repositories/ai-answer.js";
import { consumeDaily } from "../../core/db/repositories/ai-usage.js";
import { findReservationSettings } from "../../core/db/repositories/reservations.js";
import { type AnswerOptions, type AnswerTurn, MAX_QUESTION_CHARS } from "../../core/domain/ai-answer.js";
import { dayOf } from "../../core/domain/reservation.js";
import { loadCustomerConfig } from "../../core/registry/customer-config.js";
import type { Router } from "../../core/router/index.js";
import { log } from "../../core/telemetry/logger.js";
import { notifyStaff, type ReservationContext, reservationAvailable, reservationContext } from "../reservation/reservation-service.js";
import type { OutgoingMessage } from "../reviews/review-messages.js";
import type { InboundEvent } from "../webhooks/line-events.js";
import { FailureGate } from "./failure-gate.js";
import * as msg from "./answer-messages.js";
import { answerAvailable, ask } from "./answer-service.js";

/** LINEに届いた質問へのAIの自動応答（specs/line-ai-answer.md §3・§5）。 */
const WAIT_MS = 2000;
export const HISTORY_MS = 30 * 60 * 1000;
const PAUSE_MS = 12 * 60 * 60 * 1000;
const HISTORY_TURNS = 3;
const MAX_PER_GUEST = 20;
const MAX_NOTICES = 10;

interface Shop extends ReservationContext {
  options: AnswerOptions;
  shopName: string | null;
  reservation: boolean;
}
interface Pending {
  texts: string[];
  replyToken?: string;
}
export type AnswerHandler = (customer: string, customerId: string, event: InboundEvent, isStaff: boolean) => Promise<boolean>;

/** 扱ったら true。続けて届いた文章は、少し待ってまとめて1回で答える。 */
export function createAnswerHandler(router: Router, waitMs = WAIT_MS, clock = (): Date => new Date()): AnswerHandler {
  const pending = new Map<string, Pending>();
  const running = new Map<string, Promise<void>>();
  const gate = new FailureGate();

  return async (customer, customerId, event, isStaff) => {
    if (event.kind === "postback" ? !msg.isAnswerPostback(event.data) : event.kind !== "text") return false;
    const question = event.kind === "text" ? (isStaff ? msg.staffQuestion(event.text) : event.text.trim()) : undefined;
    if (event.kind === "text" && !question) return false;
    const shop = await loadShop(router, customer, customerId);
    if (!shop) return false;
    if (event.kind === "postback") {
      if (!shop.enabled) await reply(shop, event.replyToken, msg.STOPPED);
      else if (!isStaff) await askedForStaff(shop, event.userId, event.replyToken, clock());
      return true;
    }
    if (!shop.enabled || !question) return false;

    const key = `${customerId}:${event.userId}`;
    const waiting = pending.get(key);
    if (waiting) {
      waiting.texts.push(question);
      waiting.replyToken = event.replyToken ?? waiting.replyToken;
      return true;
    }
    const batch: Pending = { texts: [question], replyToken: event.replyToken };
    pending.set(key, batch);
    const before = running.get(key) ?? Promise.resolve();
    const run = before
      .then(() => new Promise((resolve) => setTimeout(resolve, waitMs)))
      .then(async () => {
        pending.delete(key);
        const text = batch.texts.join("\n");
        if (isStaff) await preview(shop, text, batch.replyToken, clock());
        else await respond(shop, gate, event.userId, text, batch.replyToken, clock());
      })
      .catch((err: unknown) => logFailure(customer, err))
      .finally(() => {
        pending.delete(key);
        if (running.get(key) === run) running.delete(key);
      });
    running.set(key, run);
    return true;
  };
}

async function loadShop(router: Router, customer: string, customerId: string): Promise<(Shop & { enabled: boolean }) | undefined> {
  const config = await loadCustomerConfig(customer);
  if (!config || !answerAvailable(config.allowed_tools)) return undefined;
  const settings = await repo.findAnswerSettings(customerId);
  if (!settings) return undefined;
  const reservation = reservationAvailable(config.allowed_tools) && ((await findReservationSettings(customerId))?.enabled ?? false);
  return { ...reservationContext(router, customer, customerId), ...settings, shopName: config.display_name ?? null, reservation };
}

async function reply(shop: Shop, replyToken: string | undefined, message: OutgoingMessage): Promise<boolean> {
  return replyToken !== undefined && (await shop.call("line.message.reply", { reply_token: replyToken, ...message }, { background: true })).ok;
}

async function respond(shop: Shop, gate: FailureGate, userId: string, text: string, replyToken: string | undefined, now: Date): Promise<void> {
  const session = await repo.findAnswerSession(shop.customerId, userId);
  if (session?.pausedUntil && session.pausedUntil > now) return;
  const history = recent(session, now);
  const first = history.length === 0;
  if (gate.isClosed(shop.customerId, now)) return;
  if (!(await repo.countAnswerFor(shop.customerId, userId, dayOf(now), MAX_PER_GUEST, now))) return;
  const question = text.slice(0, MAX_QUESTION_CHARS);
  if (text.length > MAX_QUESTION_CHARS) return handoff(shop, userId, question, now, { replyToken, first });

  const asked = await ask(shop, { question, history, options: shop.options, shopName: shop.shopName, now });
  if (asked.status === "limited") {
    if (await consumeDaily(shop.customerId, dayOf(now), "answer_limit_notice", 1)) await notifyStaff(shop, msg.staffLimit);
    return;
  }
  if (asked.status === "failed") {
    await handoff(shop, userId, question, now, { replyToken, first });
    if (gate.failed(shop.customerId, now)) await notifyStaff(shop, msg.staffDown);
    return;
  }
  gate.succeeded(shop.customerId);
  const { result } = asked;
  const message = msg.outgoing(result, shop.reservation, first);
  if (!message) return;
  const answered = result.answer !== "" || (result.kind === "booking" && shop.reservation);
  // 答えが届かなかった時も、質問が埋もれないように引き継ぐ
  if (!answered || !(await reply(shop, replyToken, message))) return handoff(shop, userId, question, now, answered ? undefined : { replyToken, first });
  await repo.saveAnswerHistory(shop.customerId, userId, [...history, { question, answer: result.answer || "予約の案内" }].slice(-HISTORY_TURNS), now);
}

const recent = (session: repo.AnswerSession | undefined, now: Date): AnswerTurn[] =>
  session && now.getTime() - session.updatedAt.getTime() < HISTORY_MS ? session.history : [];

/** スタッフに引き継ぎ、この相手への自動応答を休む。to があれば、お客様にも待ってもらうように伝える。 */
async function handoff(shop: Shop, userId: string, question: string, now: Date, to?: { replyToken: string | undefined; first: boolean }): Promise<void> {
  if (!(await repo.pauseAnswers(shop.customerId, userId, dayOf(now), new Date(now.getTime() + PAUSE_MS), now))) return;
  await repo.addUnanswered(shop.customerId, question, now);
  if (to) await reply(shop, to.replyToken, msg.handoffMessage(to.first));
  if (shop.options.notifyStaff && (await consumeDaily(shop.customerId, dayOf(now), "answer_handoff_notice", MAX_NOTICES))) {
    await notifyStaff(shop, msg.staffHandoff(question));
  }
}

async function askedForStaff(shop: Shop, userId: string, replyToken: string | undefined, now: Date): Promise<void> {
  const session = await repo.findAnswerSession(shop.customerId, userId);
  if (session?.pausedUntil && session.pausedUntil > now) return void (await reply(shop, replyToken, msg.ALREADY_ASKED));
  const question = recent(session, now).at(-1)?.question ?? "（「スタッフに聞く」が押されました。LINEのトークで内容を確かめてください）";
  await handoff(shop, userId, question, now, { replyToken, first: false });
}

/** スタッフの確認用。引き継ぎもお知らせもせず、どう返るかだけを見せる。 */
async function preview(shop: Shop, text: string, replyToken: string | undefined, now: Date): Promise<void> {
  const asked = await ask(shop, { question: text.slice(0, MAX_QUESTION_CHARS), history: [], options: shop.options, shopName: shop.shopName, now });
  const message =
    asked.status === "ok" ? msg.staffPreview(asked.result, msg.outgoing(asked.result, shop.reservation, true)) : asked.status === "limited" ? msg.staffLimit : "【確認用】AIから答えを受け取れませんでした。";
  await reply(shop, replyToken, { message });
}

async function logFailure(customer: string, err: unknown): Promise<void> {
  const message = err instanceof Error ? err.message : String(err);
  await log({ trace_id: "line_answer", customer, phase: "line_answer_failed", error_code: "UNKNOWN", message: `${message} / hint: Postgresの稼働とマイグレーションの適用を確認してください` });
}
