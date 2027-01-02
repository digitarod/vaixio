import { z } from "zod";
import type { ToolInvocationResult } from "../../core/domain/schemas.js";
import type { Connector, ConnectorContext, HealthStatus } from "../../core/ports/connector.js";
import { resolveLineAccessToken } from "../../core/registry/line-connection.js";
import { ContentSaveArgs, saveContent } from "./content.js";
import { buildMessages, MessageExtras } from "./message.js";
import { MessageReplyArgs, replyMessage } from "./reply.js";

/**
 * LINEコネクタ。顧客ごとのチャネルアクセストークンを使う（仕様: specs/line-connector.md）。
 * トークンはお客様がダッシュボードの「LINE設定」で登録したもの、無ければ従来の
 * vault://<customer>/line（環境変数）。解決は core/registry/line-connection.ts に集約している。
 */
const LINE_API_BASE = `${process.env.LINE_API_BASE_URL || "https://api.line.me"}/v2/bot`;

const MessageSendArgs = MessageExtras.extend({
  to: z.string().min(1),
  message: z.string().min(1).max(5000),
});

const ProfileGetArgs = z.object({
  userId: z.string().min(1),
});

const LineProfileResponse = z.object({
  displayName: z.string(),
  userId: z.string(),
  pictureUrl: z.string().optional(),
  statusMessage: z.string().optional(),
});

const adapter: Connector = {
  async invoke(toolName: string, args: unknown, ctx: ConnectorContext): Promise<ToolInvocationResult> {
    switch (toolName) {
      case "line.message.send":
        return sendMessage(MessageSendArgs.parse(args), ctx);
      case "line.profile.get":
        return getProfile(ProfileGetArgs.parse(args), ctx);
      case "line.content.save":
        return saveContent(ContentSaveArgs.parse(args), ctx);
      case "line.message.reply":
        return replyMessage(MessageReplyArgs.parse(args), ctx);
      default:
        return {
          ok: false,
          error: {
            code: "NOT_ALLOWED",
            message: `unknown tool: ${toolName}`,
            retriable: false,
            hint: "manifest.json の tools 一覧を確認してください",
          },
        };
    }
  },

  async healthCheck(): Promise<HealthStatus> {
    // チャネルアクセストークンは顧客ごとのためコネクタ単位の疎通確認は行わない。
    // アダプタ自体が正常にロードできていることのみを示す。
    return { platform: "line", healthy: true };
  },
};

async function sendMessage(
  args: z.infer<typeof MessageSendArgs>,
  ctx: ConnectorContext,
): Promise<ToolInvocationResult> {
  if (ctx.dryRun) {
    return { ok: true, data: { dry_run: true, would_send: { to: args.to, message: args.message } } };
  }

  const token = await resolveLineAccessToken(ctx.customer);
  const res = await fetch(`${LINE_API_BASE}/message/push`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ to: args.to, messages: buildMessages(args.message, args) }),
  });

  if (!res.ok) throwLineError(res.status, await res.json().catch(() => undefined));
  return { ok: true, data: { delivered: true } };
}

async function getProfile(args: z.infer<typeof ProfileGetArgs>, ctx: ConnectorContext): Promise<ToolInvocationResult> {
  const token = await resolveLineAccessToken(ctx.customer);
  const res = await fetch(`${LINE_API_BASE}/profile/${encodeURIComponent(args.userId)}`, {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (res.status === 404) {
    return {
      ok: false,
      error: {
        code: "INVALID_INPUT",
        message: `profile not found for userId: ${args.userId}`,
        retriable: false,
        hint: "指定のuserIdは友だち追加/ブロック解除されていないため取得できません",
      },
    };
  }
  if (!res.ok) throwLineError(res.status, await res.json().catch(() => undefined));

  // §8.4: 外部APIの応答は境界で自前検証してから正規化する。
  const profile = LineProfileResponse.parse(await res.json());
  return { ok: true, data: profile };
}

function throwLineError(status: number, body: unknown): never {
  throw Object.assign(new Error(`line api error (${status}): ${JSON.stringify(body)}`), { status });
}

export default adapter;
