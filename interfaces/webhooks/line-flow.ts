import type {
  LineDraft,
  LineDraftMedia,
  LineDraftPatch,
  LineDraftStatus,
} from "../../core/db/repositories/line-post-drafts.js";
import { OPEN_DRAFT_STATUSES } from "../../core/db/repositories/line-post-drafts.js";
import type { LineInboundConfig } from "../../core/domain/schemas.js";
import type { InboundEvent } from "./line-events.js";
import * as msg from "./line-messages.js";
import { type CallTool, publishDraft } from "./line-publish.js";

/**
 * スタッフとのやり取りの状態遷移（specs/line-image-crosspost.md §5〜§10）。
 * 画像 → キャプション → 確認 → 投稿。外部とのやり取りは deps 経由のみ（テストで差し替える）。
 */
const DRAFT_TTL_MS = 24 * 60 * 60 * 1000;
const POSTED_MEDIA_RETENTION_MS = 24 * 60 * 60 * 1000;

export interface DraftStore {
  create(input: { customerId: string; senderId: string; expiresAt: Date }): Promise<LineDraft>;
  findOpen(customerId: string, senderId: string, now: Date): Promise<LineDraft | undefined>;
  get(id: string, customerId: string): Promise<LineDraft | undefined>;
  update(id: string, patch: LineDraftPatch): Promise<void>;
  transition(id: string, from: LineDraftStatus[], to: LineDraftStatus): Promise<boolean>;
}

export interface FlowDeps {
  customerId: string;
  config: LineInboundConfig;
  callTool: CallTool;
  drafts: DraftStore;
  media: { setExpiry(id: string, at: Date): Promise<void>; remove(id: string): Promise<void> };
  now(): Date;
}

export async function handleInboundEvent(event: InboundEvent, deps: FlowDeps): Promise<void> {
  switch (event.kind) {
    case "image":
      return handleImage(event, deps);
    case "video":
      return reply(deps, event.replyToken, msg.VIDEO_NOT_SUPPORTED);
    case "text":
      return handleText(event, deps);
    case "postback":
      return handlePostback(event, deps);
  }
}

async function handleImage(event: Extract<InboundEvent, { kind: "image" }>, deps: FlowDeps): Promise<void> {
  if (event.external) return reply(deps, event.replyToken, msg.VIDEO_NOT_SUPPORTED);
  const draft =
    (await deps.drafts.findOpen(deps.customerId, event.userId, deps.now())) ??
    (await deps.drafts.create({
      customerId: deps.customerId,
      senderId: event.userId,
      expiresAt: new Date(deps.now().getTime() + DRAFT_TTL_MS),
    }));

  // 再送などで同じ画像が2回届いても1枚として扱う（§2）。
  if (draft.media.some((m) => m.line_message_id === event.messageId)) return;
  if (draft.media.length >= msg.MAX_IMAGES) return reply(deps, event.replyToken, msg.TOO_MANY_IMAGES);

  const saved = await deps.callTool("line.content.save", { message_id: event.messageId });
  if (!saved.ok) {
    return reply(deps, event.replyToken, `写真を受け取れませんでした（${saved.error.hint}）`);
  }
  const data = saved.data as { media_id: string; url: string; width?: number; height?: number };
  const item: LineDraftMedia = {
    media_id: data.media_id,
    url: data.url,
    line_message_id: event.messageId,
    image_set_id: event.imageSet?.id,
    image_set_index: event.imageSet?.index,
    image_set_total: event.imageSet?.total,
    width: data.width,
    height: data.height,
    received_at: deps.now().toISOString(),
  };
  const media = sortMedia([...draft.media, item]);

  // まとめ送信（imageSet）は全枚数が揃った時に1回だけ返信する（§5）。
  const setComplete = !event.imageSet || media.filter((m) => m.image_set_id === event.imageSet?.id).length >= event.imageSet.total;
  if (!setComplete) {
    await deps.drafts.update(draft.id, { media });
    return;
  }

  if (draft.status === "awaiting_confirm") {
    await deps.drafts.update(draft.id, { media });
    return askConfirmOrPublish({ ...draft, media }, draft.caption ?? "", event.replyToken, deps);
  }
  await deps.drafts.update(draft.id, { media, status: "awaiting_caption" });
  const prompt = msg.captionPrompt(draft.id, media.length);
  return reply(deps, event.replyToken, prompt.message, prompt.quick_reply);
}

async function handleText(event: Extract<InboundEvent, { kind: "text" }>, deps: FlowDeps): Promise<void> {
  // 画像が無い時のテキストは通常の会話とみなし無視する（§6）。
  const draft = await deps.drafts.findOpen(deps.customerId, event.userId, deps.now());
  if (!draft || draft.media.length === 0) return;
  return askConfirmOrPublish(draft, event.text.trim(), event.replyToken, deps);
}

async function handlePostback(event: Extract<InboundEvent, { kind: "postback" }>, deps: FlowDeps): Promise<void> {
  const parsed = msg.parsePostback(event.data);
  if (!parsed) return;
  const draft = await deps.drafts.get(parsed.draftId, deps.customerId);
  if (!draft || draft.senderId !== event.userId) return reply(deps, event.replyToken, msg.DRAFT_GONE);

  if (parsed.action === "cancel") {
    if (!(await deps.drafts.transition(draft.id, OPEN_DRAFT_STATUSES, "cancelled"))) {
      return reply(deps, event.replyToken, msg.DRAFT_GONE);
    }
    await Promise.all(draft.media.map((m) => deps.media.remove(m.media_id)));
    return reply(deps, event.replyToken, msg.CANCELLED);
  }
  if (parsed.action === "nocaption") {
    if (!OPEN_DRAFT_STATUSES.includes(draft.status)) return reply(deps, event.replyToken, msg.DRAFT_GONE);
    return askConfirmOrPublish(draft, "", event.replyToken, deps);
  }
  // post: 条件付き更新を通れた1回だけが投稿する（二重押し対策、§7）。
  if (!(await deps.drafts.transition(draft.id, ["awaiting_confirm"], "posting"))) {
    return reply(deps, event.replyToken, msg.DRAFT_GONE);
  }
  await reply(deps, event.replyToken, msg.POSTING);
  return publish(draft, deps);
}

async function askConfirmOrPublish(draft: LineDraft, caption: string, replyToken: string | undefined, deps: FlowDeps): Promise<void> {
  const problem = msg.captionProblem(caption, deps.config);
  if (problem) {
    await deps.drafts.update(draft.id, { status: "awaiting_caption" });
    return reply(deps, replyToken, problem);
  }
  if (deps.config.confirm === "none") {
    await deps.drafts.update(draft.id, { caption });
    if (!(await deps.drafts.transition(draft.id, OPEN_DRAFT_STATUSES, "posting"))) return;
    await reply(deps, replyToken, msg.POSTING);
    return publish({ ...draft, caption }, deps);
  }
  await deps.drafts.update(draft.id, { caption, status: "awaiting_confirm" });
  const confirm = msg.confirmMessage(draft.id, draft.media, caption, deps.config);
  return reply(deps, replyToken, confirm.message, confirm.quick_reply);
}

async function publish(draft: LineDraft, deps: FlowDeps): Promise<void> {
  const outcome = await publishDraft(draft, deps.config, deps.callTool);
  await deps.drafts.update(draft.id, { status: outcome.status, results: outcome.results });
  // Instagram/GBPが非同期で取りに来る余裕を残して24時間後に削除（§9）。
  const deleteAt = new Date(deps.now().getTime() + POSTED_MEDIA_RETENTION_MS);
  await Promise.all(draft.media.map((m) => deps.media.setExpiry(m.media_id, deleteAt)));
  // reply tokenは投稿の間に失効しうるので、結果はpushで送る（§10）。
  await deps.callTool("line.message.send", { to: draft.senderId, message: msg.resultMessage(outcome.results) });
}

async function reply(deps: FlowDeps, replyToken: string | undefined, message: string, quickReply?: msg.QuickReply[]): Promise<void> {
  if (!replyToken) return;
  const args: Record<string, unknown> = { reply_token: replyToken, message };
  if (quickReply) args.quick_reply = quickReply;
  await deps.callTool("line.message.reply", args);
}

/** まとめ送信は最初に届いた時刻の位置に、送信時の並び順（imageSet.index）で並べる。 */
function sortMedia(media: LineDraftMedia[]): LineDraftMedia[] {
  const setStart = new Map<string, string>();
  for (const m of media) {
    if (!m.image_set_id) continue;
    const current = setStart.get(m.image_set_id);
    if (!current || m.received_at < current) setStart.set(m.image_set_id, m.received_at);
  }
  const keyOf = (m: LineDraftMedia): string =>
    `${setStart.get(m.image_set_id ?? "") ?? m.received_at}|${m.image_set_id ?? m.line_message_id}|${String(m.image_set_index ?? 0).padStart(2, "0")}`;
  return [...media].sort((a, b) => keyOf(a).localeCompare(keyOf(b)));
}
