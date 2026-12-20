import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";

/**
 * LINE Webhookの境界: 署名検証とイベント構造の検証（specs/line-image-crosspost.md §2・§3）。
 * 使うフィールドだけを検証し、それ以外のフィールドやイベント種別は素通し（無視）する。
 */

/** 生バイト列に対する HMAC-SHA256(channelSecret) の Base64 と X-Line-Signature を定数時間比較する。 */
export function verifyLineSignature(rawBody: Buffer, signature: string | undefined, channelSecret: string): boolean {
  if (!signature) return false;
  const expected = createHmac("sha256", channelSecret).update(rawBody).digest();
  let presented: Buffer;
  try {
    presented = Buffer.from(signature, "base64");
  } catch {
    return false;
  }
  return presented.length === expected.length && timingSafeEqual(presented, expected);
}

const Source = z.object({
  type: z.string(),
  userId: z.string().optional(),
});

const ImageSet = z.object({
  id: z.string(),
  index: z.number().int().min(1),
  total: z.number().int().min(1),
});

const Message = z.object({
  id: z.string(),
  type: z.string(),
  text: z.string().optional(),
  imageSet: ImageSet.optional(),
  contentProvider: z.object({ type: z.string() }).optional(),
});

export const LineEvent = z.object({
  type: z.string(),
  timestamp: z.number().optional(),
  replyToken: z.string().optional(),
  source: Source.optional(),
  message: Message.optional(),
  postback: z.object({ data: z.string() }).optional(),
  webhookEventId: z.string().optional(),
  deliveryContext: z.object({ isRedelivery: z.boolean() }).optional(),
});
export type LineEvent = z.infer<typeof LineEvent>;

export const LineWebhookBody = z.object({
  destination: z.string().optional(),
  events: z.array(z.unknown()),
});

/** フローが扱う形に絞ったイベント。対象外は undefined。 */
export type InboundEvent =
  | { kind: "image"; userId: string; replyToken?: string; messageId: string; imageSet?: z.infer<typeof ImageSet>; external: boolean }
  | { kind: "video"; userId: string; replyToken?: string }
  | { kind: "text"; userId: string; replyToken?: string; text: string }
  | { kind: "postback"; userId: string; replyToken?: string; data: string };

export function toInboundEvent(raw: unknown): InboundEvent | undefined {
  const parsed = LineEvent.safeParse(raw);
  if (!parsed.success) return undefined;
  const event = parsed.data;
  // 1対1トークのみ。グループ・トークルームは対象外（§3）。
  if (event.source?.type !== "user" || !event.source.userId) return undefined;
  const base = { userId: event.source.userId, replyToken: event.replyToken };

  if (event.type === "postback" && event.postback) return { kind: "postback", ...base, data: event.postback.data };
  if (event.type !== "message" || !event.message) return undefined;

  const message = event.message;
  if (message.type === "image") {
    return {
      kind: "image",
      ...base,
      messageId: message.id,
      imageSet: message.imageSet,
      external: message.contentProvider?.type === "external",
    };
  }
  if (message.type === "video") return { kind: "video", ...base };
  if (message.type === "text" && message.text !== undefined) return { kind: "text", ...base, text: message.text };
  return undefined;
}
