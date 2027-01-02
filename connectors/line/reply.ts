import { z } from "zod";
import type { ToolInvocationResult } from "../../core/domain/schemas.js";
import type { ConnectorContext } from "../../core/ports/connector.js";
import { resolveLineAccessToken } from "../../core/registry/line-connection.js";
import { buildMessages, MessageExtras } from "./message.js";

/**
 * line.message.reply: Webhookで受け取ったreply tokenで返信する（無料・通数を消費しない）。
 * クイックリプライ（postback/メッセージ）ボタンを付けられる。specs/line-image-crosspost.md §6・§7。
 */
const LINE_API_BASE = `${process.env.LINE_API_BASE_URL || "https://api.line.me"}/v2/bot`;

export const MessageReplyArgs = MessageExtras.extend({
  reply_token: z.string().min(1),
  message: z.string().min(1).max(5000),
});

export async function replyMessage(
  args: z.infer<typeof MessageReplyArgs>,
  ctx: ConnectorContext,
): Promise<ToolInvocationResult> {
  if (ctx.dryRun) {
    return { ok: true, data: { dry_run: true, would_reply: { message: args.message, quick_reply: args.quick_reply ?? [], ...(args.buttons ? { buttons: args.buttons } : {}) } } };
  }

  const token = await resolveLineAccessToken(ctx.customer);
  const res = await fetch(`${LINE_API_BASE}/message/reply`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ replyToken: args.reply_token, messages: buildMessages(args.message, args) }),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => undefined);
    throw Object.assign(new Error(`line api error (${res.status}): ${JSON.stringify(body)}`), { status: res.status });
  }
  return { ok: true, data: { delivered: true } };
}
