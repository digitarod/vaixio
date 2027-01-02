import express, { type Express, type Request, type Response } from "express";
import { findCustomerBySlug } from "../../core/db/repositories/customers.js";
import * as drafts from "../../core/db/repositories/line-post-drafts.js";
import * as lineSettings from "../../core/db/repositories/line-settings.js";
import type { LineInboundConfig } from "../../core/domain/schemas.js";
import { deleteMedia, setMediaExpiry } from "../../core/media/media-store.js";
import { type LineConnection, loadLineConnection, resolveLineAccessToken } from "../../core/registry/line-connection.js";
import type { Router } from "../../core/router/index.js";
import { log } from "../../core/telemetry/logger.js";
import { generateTraceId } from "../../core/telemetry/trace.js";
import { createAnswerHandler } from "../answer/answer-flow.js";
import { getDisplayName } from "../line/line-api.js";
import { hashSenderCode, parseRegistration } from "../line/sender-code.js";
import { handleReservationEvent } from "../reservation/reservation-flow.js";
import { handleReviewEvent } from "../reviews/review-flow.js";
import { type InboundEvent, LineWebhookBody, toInboundEvent, verifyLineSignature } from "./line-events.js";
import { type FlowDeps, handleInboundEvent } from "./line-flow.js";
import { createLineForwarder, type LineDelivery } from "./line-forward.js";
import { NO_TARGETS, REGISTERED } from "./line-messages.js";

/**
 * LINE Webhookの受け口 `POST /webhooks/line/<customer>`（specs/line-image-crosspost.md §2・§3）。
 * 署名検証には生バイト列が必要なため、express.json() が全体にかかったMCP用アプリより前段の
 * アプリに mount する（interfaces/mcp/server.ts）。検証OKなら即200を返し、処理は非同期で行う。
 */
export interface LineWebhookOptions {
  /** テスト用: イベント処理を差し替える。既定は Router 経由の実処理。 */
  handle?: (customer: string, customerId: string, config: LineInboundConfig, event: InboundEvent) => Promise<void>;
  resolveCustomerId?: (slug: string) => Promise<string | undefined>;
  /** テスト用: 転送を差し替える。 */
  forward?: (delivery: LineDelivery) => Promise<void>;
}

export function mountLineWebhook(app: Express, router: Router, options: LineWebhookOptions = {}): void {
  const handle = options.handle ?? defaultHandler(router);
  const resolveCustomerId = options.resolveCustomerId ?? (async (slug: string) => (await findCustomerBySlug(slug))?.id);
  const forward = options.forward ?? createLineForwarder();
  const answer = createAnswerHandler(router);
  const queue = new KeyedQueue();

  app.post("/webhooks/line/:customer", express.raw({ type: "*/*", limit: "1mb" }), async (req: Request, res: Response) => {
    const customer = req.params.customer;
    let connection: LineConnection | undefined;
    try {
      connection = await loadLineConnection(customer);
    } catch (err) {
      await logFailure(customer, "line_webhook_failed", err, "DATABASE_URL とPostgresの稼働、マイグレーションの適用を確認してください");
      res.status(503).send("database unavailable");
      return;
    }
    if (!connection) {
      res.status(404).send("not found");
      return;
    }

    let secret: string;
    try {
      secret = connection.channelSecret();
    } catch (err) {
      await logFailure(customer, "line_webhook_not_configured", err, "画面の設定ならVAULT_ENCRYPTION_KEY、従来方式ならVAULT__<CUSTOMER>__LINE_CHANNEL_SECRETを確認してください");
      res.status(503).send("not configured");
      return;
    }

    const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    const signature = req.header("x-line-signature");
    if (!signature || !verifyLineSignature(rawBody, signature, secret)) {
      res.status(401).send("invalid signature");
      return;
    }

    let events: unknown[];
    try {
      events = LineWebhookBody.parse(JSON.parse(rawBody.toString("utf8"))).events;
    } catch {
      res.status(400).send("invalid body");
      return;
    }

    let customerId: string | undefined;
    try {
      customerId = connection.customerId ?? (await resolveCustomerId(customer));
    } catch (err) {
      await logFailure(customer, "line_webhook_failed", err, "DATABASE_URL とPostgresの稼働を確認してください");
    }
    if (!customerId) {
      res.status(503).send("database unavailable");
      return;
    }
    res.status(200).end();

    const { inbound, managedBy } = connection;
    const allowed = new Set(connection.allowedSenders);
    const id = customerId;
    if (managedBy === "dashboard" && events.length > 0) {
      forward({ customer, customerId: id, channelSecret: secret, rawBody, signature, staff: allowed }).catch((err: unknown) =>
        logFailure(customer, "line_forward_failed", err, "Postgresの稼働とline_destinationsのマイグレーション適用を確認してください"),
      );
    }
    for (const raw of events) {
      const event = toInboundEvent(raw);
      if (!event) continue;
      queue.run(`${customer}:${event.userId}`, async () => {
        try {
          if (managedBy === "dashboard" && (await tryRegisterSender(router, customer, id, event))) return;
          if (managedBy === "dashboard" && (await handleReservationEvent(router, customer, id, event, allowed.has(event.userId)))) return;
          if (managedBy === "dashboard" && (await answer(customer, id, event, allowed.has(event.userId)))) return;
          if (!allowed.has(event.userId)) {
            if (event.kind === "image") {
              // お店のお客様かもしれないので、送信者のIDは残さない（privacy-ja.ts §1）
              await log({ trace_id: "line_webhook", customer, phase: "line_webhook_sender_not_allowed" });
            }
          } else if (managedBy === "dashboard" && (await handleReviewEvent(router, customer, id, event))) {
            return;
          } else if (inbound) {
            await handle(customer, id, inbound, event);
          } else if (event.kind === "image") {
            await replyText(router, customer, event.replyToken, NO_TARGETS);
          }
        } catch (err) {
          await logFailure(customer, "line_webhook_failed", err, "vaixio.errors.recent と line_post_drafts の状態を確認してください");
        }
      });
    }
  });
}

function defaultHandler(router: Router): NonNullable<LineWebhookOptions["handle"]> {
  return async (customer, customerId, config, event) => {
    const traceId = generateTraceId();
    const deps: FlowDeps = {
      customerId,
      config,
      callTool: (toolName, args) => router.handleToolCall({ toolName, args, customer, traceId, forceDryRun: false }),
      drafts: {
        create: (input) => drafts.createLineDraft(input),
        findOpen: (cid, sender, now) => drafts.findOpenLineDraft(cid, sender, now),
        get: (id, cid) => drafts.getLineDraft(id, cid),
        update: (id, patch) => drafts.updateLineDraft(id, patch),
        transition: (id, from, to) => drafts.transitionLineDraft(id, from, to),
      },
      media: { setExpiry: setMediaExpiry, remove: deleteMedia },
      now: () => new Date(),
    };
    await handleInboundEvent(event, deps);
  };
}

/** 「登録 <コード>」なら送信者として登録する。コードが無効なら何も返信せず false（specs/dashboard-line-settings.md §4）。 */
async function tryRegisterSender(router: Router, customer: string, customerId: string, event: InboundEvent): Promise<boolean> {
  const code = event.kind === "text" ? parseRegistration(event.text) : undefined;
  if (!code) return false;
  if (!(await lineSettings.redeemLineSenderCode(customerId, hashSenderCode(code), event.userId))) return false;
  await log({ trace_id: "line_webhook", customer, phase: "line_sender_registered" });
  await replyText(router, customer, event.replyToken, REGISTERED);
  const name = await getDisplayName(await resolveLineAccessToken(customer), event.userId);
  if (name) await lineSettings.setLineSenderName(customerId, event.userId, name);
  return true;
}

async function replyText(router: Router, customer: string, replyToken: string | undefined, message: string): Promise<void> {
  if (!replyToken) return;
  await router.handleToolCall({
    toolName: "line.message.reply",
    args: { reply_token: replyToken, message },
    customer,
    traceId: generateTraceId(),
    forceDryRun: false,
  });
}

async function logFailure(customer: string, phase: string, err: unknown, hint: string): Promise<void> {
  const message = err instanceof Error ? err.message : String(err);
  await log({ trace_id: "line_webhook", customer, phase, error_code: "UNKNOWN", message: `${message} / hint: ${hint}` });
}

/** 同じキー（顧客×送信者）の処理を1つずつ順番に実行する。まとめ送信の画像が同時に届いても下書きが壊れない。 */
export class KeyedQueue {
  private readonly tails = new Map<string, Promise<void>>();

  run(key: string, task: () => Promise<void>): Promise<void> {
    const previous = this.tails.get(key) ?? Promise.resolve();
    const next = previous.then(task, task);
    const tail = next.finally(() => {
      if (this.tails.get(key) === tail) this.tails.delete(key);
    });
    this.tails.set(key, tail);
    return next;
  }
}
