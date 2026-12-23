import { z } from "zod";
import type { OAuthTokenRecord, ToolInvocationResult } from "../../core/domain/schemas.js";
import type { Connector, ConnectorContext, HealthStatus } from "../../core/ports/connector.js";
import { tiktokPost } from "./api.js";
import { invalidInput, TikTokToolError } from "./errors.js";
import { planPost, PostCreateArgs } from "./post-request.js";
import { getConnectedToken, isToolResult, resolveFreshToken, unconnectedError } from "./token.js";

/**
 * TikTokコネクタ（specs/tiktok-connector.md）。顧客は `GET /oauth/tiktok/start?customer=<slug>` で
 * TikTokアカウントを連携するだけ（interfaces/oauth/tiktok-connect.ts）。投稿は非同期で、
 * tiktok.post.create は publish_id を返すだけ。完了確認は tiktok.post.status で行う。
 */
const CreatorInfoArgs = z.object({});
const PostStatusArgs = z.object({ publish_id: z.string().min(1) });

const CreatorInfoData = z.object({
  creator_avatar_url: z.string().optional(),
  creator_username: z.string().optional(),
  creator_nickname: z.string().optional(),
  privacy_level_options: z.array(z.string()),
  comment_disabled: z.boolean().optional(),
  duet_disabled: z.boolean().optional(),
  stitch_disabled: z.boolean().optional(),
  max_video_post_duration_sec: z.number().optional(),
});
const PublishInitData = z.object({ publish_id: z.string() });
const StatusData = z.object({
  status: z.string(),
  fail_reason: z.string().optional(),
  // TikTokのドキュメント上の綴りのまま（publicaly）
  publicaly_available_post_id: z.array(z.union([z.number(), z.string()])).optional(),
});

const REQUIRED_ENV = ["TIKTOK_CLIENT_KEY", "TIKTOK_CLIENT_SECRET", "VAIXIO_PUBLIC_BASE_URL", "OAUTH_STATE_SECRET"];

const adapter: Connector = {
  async invoke(toolName: string, args: unknown, ctx: ConnectorContext): Promise<ToolInvocationResult> {
    try {
      switch (toolName) {
        case "tiktok.creator.info":
          CreatorInfoArgs.parse(args);
          return await withToken(ctx, async (token) => ({ ok: true, data: toCreatorInfo(await fetchCreatorInfo(token, ctx)) }));
        case "tiktok.post.create":
          return await createPost(PostCreateArgs.parse(args), ctx);
        case "tiktok.post.status":
          return await fetchStatus(PostStatusArgs.parse(args), ctx);
        default:
          return {
            ok: false,
            error: { code: "NOT_ALLOWED", message: `unknown tool: ${toolName}`, retriable: false, hint: "manifest.json の tools 一覧を確認してください" },
          };
      }
    } catch (err) {
      if (err instanceof TikTokToolError) return { ok: false, error: err.toolError };
      throw err;
    }
  },

  async healthCheck(): Promise<HealthStatus> {
    const missing = REQUIRED_ENV.filter((name) => !process.env[name]);
    if (missing.length > 0) return { platform: "tiktok", healthy: false, detail: `未設定の環境変数: ${missing.join(", ")}` };
    // 顧客個別のトークンはここでは検証しない（customer文脈が無いため）。
    return { platform: "tiktok", healthy: true };
  },
};

async function withToken(
  ctx: ConnectorContext,
  fn: (token: OAuthTokenRecord) => Promise<ToolInvocationResult>,
): Promise<ToolInvocationResult> {
  const token = await resolveFreshToken(ctx.customer);
  if (isToolResult(token)) return token;
  return fn(token);
}

function fetchCreatorInfo(token: OAuthTokenRecord, ctx: ConnectorContext) {
  return tiktokPost("/v2/post/publish/creator_info/query/", token.accessToken, {}, CreatorInfoData, ctx.customer);
}

function toCreatorInfo(info: z.infer<typeof CreatorInfoData>) {
  return {
    creatorUsername: info.creator_username,
    creatorNickname: info.creator_nickname,
    creatorAvatarUrl: info.creator_avatar_url,
    privacyLevelOptions: info.privacy_level_options,
    commentDisabled: info.comment_disabled ?? false,
    duetDisabled: info.duet_disabled ?? false,
    stitchDisabled: info.stitch_disabled ?? false,
    maxVideoPostDurationSec: info.max_video_post_duration_sec,
  };
}

async function createPost(args: PostCreateArgs, ctx: ConnectorContext): Promise<ToolInvocationResult> {
  const plan = planPost(args);
  if ("ok" in plan) return plan;

  const dryRun = ctx.dryRun || args.dry_run === true;
  if (dryRun) {
    // TikTokへは何も送らない。投稿先は連携時に保存したアカウント名で示す。
    const stored = await getConnectedToken(ctx.customer);
    if (!stored) return unconnectedError(ctx.customer);
    return {
      ok: true,
      data: {
        dry_run: true,
        account_name: stored.accountName ?? stored.accountId,
        would_post: { mode: args.mode, media_type: args.media_type, endpoint: plan.path, body: plan.body },
        ...(plan.privacyLevel ? { privacy_level: plan.privacyLevel } : {}),
        ...(plan.notes.length > 0 ? { notes: plan.notes } : {}),
      },
    };
  }

  return withToken(ctx, async (token) => {
    let accountName = token.accountName ?? token.accountId;
    if (args.mode === "direct" && plan.privacyLevel) {
      // 監査要件どおり投稿のたびに最新の投稿者情報を取り、選べる公開範囲か確認する
      const info = await fetchCreatorInfo(token, ctx);
      accountName = info.creator_nickname ?? info.creator_username ?? accountName;
      if (!info.privacy_level_options.includes(plan.privacyLevel)) {
        return invalidInput(
          `privacy_level ${plan.privacyLevel} is not allowed for this creator`,
          `このアカウントで選べる公開範囲は ${info.privacy_level_options.join(", ")} です`,
        );
      }
    }

    const data = await tiktokPost(plan.path, token.accessToken, plan.body, PublishInitData, ctx.customer);
    return {
      ok: true,
      data: {
        publish_id: data.publish_id,
        mode: args.mode,
        media_type: args.media_type,
        account_name: accountName,
        ...(plan.privacyLevel ? { privacy_level: plan.privacyLevel } : {}),
        ...(plan.notes.length > 0 ? { notes: plan.notes } : {}),
      },
    };
  });
}

async function fetchStatus(args: z.infer<typeof PostStatusArgs>, ctx: ConnectorContext): Promise<ToolInvocationResult> {
  return withToken(ctx, async (token) => {
    const data = await tiktokPost(
      "/v2/post/publish/status/fetch/",
      token.accessToken,
      { publish_id: args.publish_id },
      StatusData,
      ctx.customer,
    );
    return {
      ok: true,
      data: {
        publish_id: args.publish_id,
        status: data.status,
        ...(data.fail_reason ? { fail_reason: data.fail_reason } : {}),
        ...(data.publicaly_available_post_id?.length ? { post_ids: data.publicaly_available_post_id.map(String) } : {}),
      },
    };
  });
}

export default adapter;
