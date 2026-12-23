import express, { type Express, type Request, type Response } from "express";
import { resolveCredential } from "../../core/auth-vault/index.js";
import { findCustomerBySlug } from "../../core/db/repositories/customers.js";
import * as drafts from "../../core/db/repositories/line-post-drafts.js";
import type { CustomerConfig } from "../../core/domain/schemas.js";
import { deleteMedia, setMediaExpiry } from "../../core/media/media-store.js";
import { loadCustomerConfig } from "../../core/registry/customer-config.js";
import type { Router } from "../../core/router/index.js";
import { log } from "../../core/telemetry/logger.js";
import { generateTraceId } from "../../core/telemetry/trace.js";
import { type InboundEvent, LineWebhookBody, toInboundEvent, verifyLineSignature } from "./line-events.js";
import { type FlowDeps, handleInboundEvent } from "./line-flow.js";

/**
 * LINE Webhookの受け口 `POST /webhooks/line/<customer>`（specs/line-image-crosspost.md §2・§3）。
 * 署名検証には生バイト列が必要なため、express.json() が全体にかかったMCP用アプリより前段の
 * アプリに mount する（interfaces/mcp/server.ts）。検証OKなら即200を返し、処理は非同期で行う。
 */
export interface LineWebhookOptions {
  /** テスト用: イベント処理を差し替える。既定は Router 経由の実処理。 */
  handle?: (customer: string, customerId: string, config: CustomerConfig, event: InboundEvent) => Promise<void>;
  resolveCustomerId?: (slug: string) => Promise<string | undefined>;
}

export function mountLineWebhook(app: Express, router: Router, options: LineWebhookOptions = {}): void {
  const handle = options.handle ?? defaultHandler(router);
  const resolveCustomerId = options.resolveCustomerId ?? (async (slug: string) => (await findCustomerBySlug(slug))?.id);
  const queue = new KeyedQueue();

  app.post("/webhooks/line/:customer", express.raw({ type: "*/*", limit: "1mb" }), async (req: Request, res: Response) => {
    const customer = req.params.customer;
    const config = await loadCustomerConfig(customer);
    if (!config?.line_inbound) {
      res.status(404).send("not found");
      return;
    }

    let secret: string;
    try {
      secret = resolveCredential(config.credentials.line_channel_secret ?? `vault://${customer}/line_channel_secret`);
    } catch (err) {
      await logFailure(customer, "line_webhook_not_configured", err, "チャネルシークレット(VAULT__<CUSTOMER>__LINE_CHANNEL_SECRET)を設定してください");
      res.status(503).send("not configured");
      return;
    }

    const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    if (!verifyLineSignature(rawBody, req.header("x-line-signature"), secret)) {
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
      customerId = await resolveCustomerId(customer);
    } catch (err) {
      await logFailure(customer, "line_webhook_failed", err, "DATABASE_URL とPostgresの稼働を確認してください");
    }
    if (!customerId) {
      res.status(503).send("database unavailable");
      return;
    }
    res.status(200).end();

    const allowed = new Set(config.line_inbound.allowed_senders);
    for (const raw of events) {
      const event = toInboundEvent(raw);
      if (!event) continue;
      if (!allowed.has(event.userId)) {
        if (event.kind === "image") {
          await log({ trace_id: "line_webhook", customer, phase: "line_webhook_sender_not_allowed", message: `userId=${event.userId}` });
        }
        continue;
      }
      const id = customerId;
      queue.run(`${customer}:${event.userId}`, () =>
        handle(customer, id, config, event).catch((err) =>
          logFailure(customer, "line_webhook_failed", err, "vaixio.errors.recent と line_post_drafts の状態を確認してください"),
        ),
      );
    }
  });
}

function defaultHandler(router: Router): NonNullable<LineWebhookOptions["handle"]> {
  return async (customer, customerId, config, event) => {
    const traceId = generateTraceId();
    const deps: FlowDeps = {
      customerId,
      config: config.line_inbound!,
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
