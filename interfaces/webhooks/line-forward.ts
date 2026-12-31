import { createHmac } from "node:crypto";
import * as repo from "../../core/db/repositories/line-destinations.js";
import { log } from "../../core/telemetry/logger.js";
import { type ForwardResult, postToDestination } from "../line/forward-target.js";
import { parseRegistration } from "../line/sender-code.js";
import { LineEvent } from "./line-events.js";

/** LINEから届いた通知を、お店が登録した転送先へ送る（specs/line-webhook-forwarding.md §2・§3）。本文とURLはログに出さない。 */
export interface LineDelivery {
  customer: string;
  customerId: string;
  channelSecret: string;
  rawBody: Buffer;
  signature: string;
  staff: ReadonlySet<string>;
}

export interface ForwardDeps {
  list: (customerId: string) => Promise<repo.LineDestination[]>;
  record: (id: string, result: { ok: boolean; detail: string }) => Promise<void>;
  post: (url: string, body: Buffer, signature: string) => Promise<ForwardResult>;
  wait: (ms: number) => Promise<void>;
}

const RETRY_DELAYS_MS = [2_000, 10_000];
const MAX_IN_FLIGHT = 50;

const defaultDeps: ForwardDeps = {
  list: (customerId) => repo.listLineDestinations(customerId),
  record: (id, result) => repo.recordLineDestinationResult(id, result),
  post: postToDestination,
  wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

const KIND_OF: Record<string, repo.LineEventKind> = {
  message: "message",
  unsend: "message",
  postback: "postback",
  follow: "friend",
  unfollow: "friend",
};

export function signLineBody(body: Buffer, channelSecret: string): string {
  return createHmac("sha256", channelSecret).update(body).digest("base64");
}

/** 転送先に送る本文と署名。対象のイベントが無ければ undefined。全部が対象なら届いたものをそのまま返す。 */
export function selectForDestination(
  delivery: Pick<LineDelivery, "rawBody" | "signature" | "channelSecret" | "staff">,
  destination: Pick<repo.LineDestination, "kinds" | "includeStaff">,
): { body: Buffer; signature: string } | undefined {
  const payload = JSON.parse(delivery.rawBody.toString("utf8")) as { events: unknown[] };
  const events = payload.events.filter((raw) => {
    const parsed = LineEvent.safeParse(raw);
    if (!parsed.success) return destination.kinds.includes("other");
    const { type, source, message } = parsed.data;
    if (!destination.kinds.includes(KIND_OF[type] ?? "other")) return false;
    if (destination.includeStaff) return true;
    const registering = source?.type === "user" && message?.text !== undefined && parseRegistration(message.text) !== undefined;
    return !registering && !(source?.userId !== undefined && delivery.staff.has(source.userId));
  });
  if (events.length === 0) return undefined;
  if (events.length === payload.events.length) return { body: delivery.rawBody, signature: delivery.signature };
  const body = Buffer.from(JSON.stringify({ ...payload, events }), "utf8");
  return { body, signature: signLineBody(body, delivery.channelSecret) };
}

export function createLineForwarder(overrides: Partial<ForwardDeps> = {}): (delivery: LineDelivery) => Promise<void> {
  const deps = { ...defaultDeps, ...overrides };
  const inFlight = new Map<string, number>();

  async function send(url: string, body: Buffer, signature: string): Promise<ForwardResult> {
    let result = await deps.post(url, body, signature);
    for (const delay of RETRY_DELAYS_MS) {
      if (result.ok || !result.retryable) break;
      await deps.wait(delay);
      result = await deps.post(url, body, signature);
    }
    return result;
  }

  async function forwardTo(destination: repo.LineDestination, delivery: LineDelivery): Promise<void> {
    const selected = selectForDestination(delivery, destination);
    if (!selected) return;
    const { id } = destination;
    const running = inFlight.get(id) ?? 0;
    let result: ForwardResult = { ok: false, detail: "busy", retryable: false };
    if (running < MAX_IN_FLIGHT) {
      inFlight.set(id, running + 1);
      try {
        result = await send(destination.url, selected.body, selected.signature);
      } finally {
        const left = (inFlight.get(id) ?? 1) - 1;
        if (left > 0) inFlight.set(id, left);
        else inFlight.delete(id);
      }
    }
    if (!result.ok) {
      await log({
        trace_id: "line_webhook",
        customer: delivery.customer,
        phase: "line_forward_failed",
        error_code: "UPSTREAM_DOWN",
        message: `destination=${id} ${result.detail} / hint: LINE設定の「ほかのサービスへの転送」で接続を確認し、転送先のサービスが動いているか調べてください`,
      });
    }
    await deps.record(id, { ok: result.ok, detail: result.detail });
  }

  return async (delivery) => {
    const destinations = (await deps.list(delivery.customerId)).filter((d) => d.enabled);
    const results = await Promise.allSettled(destinations.map((d) => forwardTo(d, delivery)));
    const failed = results.find((r): r is PromiseRejectedResult => r.status === "rejected");
    if (failed) throw failed.reason;
  };
}
