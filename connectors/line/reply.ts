import { z } from "zod";
import type { ToolInvocationResult } from "../../core/domain/schemas.js";
import type { ConnectorContext } from "../../core/ports/connector.js";
import { resolveLineAccessToken } from "../../core/registry/line-connection.js";

/**
 * line.message.reply: Webhookで受け取ったreply tokenで返信する（無料・通数を消費しない）。
 * クイックリプライ（postback/メッセージ）ボタンを付けられる。specs/line-image-crosspost.md §6・§7。
 */
const LINE_API_BASE = `${process.env.LINE_API_BASE_URL || "https://api.line.me"}/v2/bot`;

const QuickReplyItem = z.object({
  label: z.string().min(1).max(20),
  postback_data: z.string().min(1).max(300).optional(),
  text: z.string().min(1).max(300).optional(),
});

export const MessageReplyArgs = z.object({
  reply_token: z.string().min(1),
  message: z.string().min(1).max(5000),
  quick_reply: z.array(QuickReplyItem).max(13).optional(),
});

export async function replyMessage(
  args: z.infer<typeof MessageReplyArgs>,
  ctx: ConnectorContext,
): Promise<ToolInvocationResult> {
  if (ctx.dryRun) {
    return { ok: true, data: { dry_run: true, would_reply: { message: args.message, quick_reply: args.quick_reply ?? [] } } };
  }

  const message: Record<string, unknown> = { type: "text", text: args.message };
  if (args.quick_reply && args.quick_reply.length > 0) {
    message.quickReply = { items: args.quick_reply.map(toQuickReplyItem) };
  }

  const token = await resolveLineAccessToken(ctx.customer);
  const res = await fetch(`${LINE_API_BASE}/message/reply`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ replyToken: args.reply_token, messages: [message] }),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => undefined);
    throw Object.assign(new Error(`line api error (${res.status}): ${JSON.stringify(body)}`), { status: res.status });
  }
  return { ok: true, data: { delivered: true } };
}

function toQuickReplyItem(item: z.infer<typeof QuickReplyItem>): Record<string, unknown> {
  const action = item.postback_data
    ? { type: "postback", label: item.label, data: item.postback_data, displayText: item.text ?? item.label }
    : { type: "message", label: item.label, text: item.text ?? item.label };
  return { type: "action", action };
}
