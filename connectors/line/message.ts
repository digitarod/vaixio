import { z } from "zod";

/** 送信（push）と返信（reply）で共通の、LINEメッセージの組み立て。 */
const QuickReplyItem = z.object({
  label: z.string().min(1).max(20),
  postback_data: z.string().min(1).max(300).optional(),
  text: z.string().min(1).max(300).optional(),
});

export const MessageExtras = z.object({
  quick_reply: z.array(QuickReplyItem).max(13).optional(),
  /** トークに残るボタン。本文の後に、別の吹き出しで付く（specs/review-reply.md §5） */
  buttons: z.object({ text: z.string().min(1).max(160), items: z.array(QuickReplyItem).min(1).max(4) }).optional(),
});

export function buildMessages(text: string, extras: z.infer<typeof MessageExtras>): Record<string, unknown>[] {
  const messages: Record<string, unknown>[] = [{ type: "text", text }];
  if (extras.buttons) {
    const { text: title, items } = extras.buttons;
    messages.push({ type: "template", altText: title, template: { type: "buttons", text: title, actions: items.map(toAction) } });
  }
  if (extras.quick_reply && extras.quick_reply.length > 0) {
    // クイックリプライは最後の吹き出しに付けた時だけ表示される
    messages[messages.length - 1].quickReply = { items: extras.quick_reply.map((item) => ({ type: "action", action: toAction(item) })) };
  }
  return messages;
}

function toAction(item: z.infer<typeof QuickReplyItem>): Record<string, unknown> {
  return item.postback_data
    ? { type: "postback", label: item.label, data: item.postback_data, displayText: item.text ?? item.label }
    : { type: "message", label: item.label, text: item.text ?? item.label };
}
