import { z } from "zod";
import type { ToolInvocationResult } from "../../core/domain/schemas.js";
import { invalidInput } from "./errors.js";

/**
 * tiktok.post.create の入力検証と、TikTokへ送るリクエスト（エンドポイント＋ボディ）の組み立てのみを担う。
 * 副作用なし（dry_runのプレビューと実送信で同じ組み立て結果を使う）。specs/tiktok-connector.md「ツール2」。
 */
export const PrivacyLevel = z.enum(["PUBLIC_TO_EVERYONE", "MUTUAL_FOLLOW_FRIENDS", "FOLLOWER_OF_CREATOR", "SELF_ONLY"]);

export const PostCreateArgs = z.object({
  mode: z.enum(["inbox", "direct"]),
  media_type: z.enum(["video", "photo"]),
  video_url: z.string().url().optional(),
  photo_urls: z.array(z.string().url()).min(1).max(35).optional(),
  photo_cover_index: z.number().int().min(0).optional(),
  title: z.string().max(2200).optional(),
  description: z.string().max(4000).optional(),
  privacy_level: PrivacyLevel.optional(),
  disable_comment: z.boolean().optional(),
  disable_duet: z.boolean().optional(),
  disable_stitch: z.boolean().optional(),
  brand_content_toggle: z.boolean().optional(),
  brand_organic_toggle: z.boolean().optional(),
  is_aigc: z.boolean().optional(),
  dry_run: z.boolean().optional(),
});
export type PostCreateArgs = z.infer<typeof PostCreateArgs>;

const PHOTO_TITLE_MAX = 90;
export const UNAUDITED_NOTE = "VAIXIOのTikTokアプリが監査前のため、非公開(SELF_ONLY)で投稿しました";

export interface PlannedPost {
  path: string;
  body: Record<string, unknown>;
  /** directのときTikTokへ送るprivacy_level（監査前の置き換え後） */
  privacyLevel?: z.infer<typeof PrivacyLevel>;
  notes: string[];
}

export function isClientAudited(): boolean {
  return process.env.TIKTOK_CLIENT_AUDITED === "true";
}

function mediaUrlPrefixes(): string[] {
  return (process.env.TIKTOK_MEDIA_URL_PREFIXES ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

/** 入力を検証し、送信内容を組み立てる。不正な入力なら INVALID_INPUT の ToolInvocationResult を返す。 */
export function planPost(args: PostCreateArgs): PlannedPost | ToolInvocationResult {
  const urls = args.media_type === "video" ? (args.video_url ? [args.video_url] : []) : (args.photo_urls ?? []);
  if (urls.length === 0) {
    const field = args.media_type === "video" ? "video_url" : "photo_urls";
    return invalidInput(`${field} is required for media_type=${args.media_type}`, `media_type=${args.media_type} では ${field} を指定してください`);
  }

  const prefixes = mediaUrlPrefixes();
  const unverified = urls.filter((u) => !prefixes.some((p) => u.startsWith(p)));
  if (unverified.length > 0) {
    return invalidInput(
      `media url is not under a verified prefix: ${unverified.join(", ")}`,
      prefixes.length === 0
        ? "TIKTOK_MEDIA_URL_PREFIXES が未設定です。TikTok Developer Portalで所有確認したURLプレフィックスを設定してください"
        : `所有確認済みのメディア置き場（${prefixes.join(", ")}）にアップロードしてからURLを渡してください`,
    );
  }

  if (args.media_type === "photo") {
    if (args.title && [...args.title].length > PHOTO_TITLE_MAX) {
      return invalidInput(`photo title exceeds ${PHOTO_TITLE_MAX} characters`, `画像投稿のtitleは${PHOTO_TITLE_MAX}文字以内にしてください。長い文章は description に入れてください`);
    }
    const cover = args.photo_cover_index ?? 0;
    if (cover >= urls.length) {
      return invalidInput(`photo_cover_index ${cover} is out of range`, `photo_cover_index は 0〜${urls.length - 1} の範囲で指定してください`);
    }
  }

  return args.mode === "direct" ? planDirect(args, urls) : planInbox(args, urls);
}

function planDirect(args: PostCreateArgs, urls: string[]): PlannedPost | ToolInvocationResult {
  if (!args.privacy_level) {
    return invalidInput(
      "privacy_level is required for mode=direct",
      "direct投稿では公開範囲を明示的に選んでください（既定値はありません）。選べる値は tiktok.creator.info の privacyLevelOptions で確認できます",
    );
  }
  const notes: string[] = [];
  let privacyLevel = args.privacy_level;
  if (!isClientAudited() && privacyLevel !== "SELF_ONLY") {
    privacyLevel = "SELF_ONLY";
    notes.push(UNAUDITED_NOTE);
  }
  if (args.brand_content_toggle && privacyLevel === "SELF_ONLY") {
    return invalidInput(
      "brand_content_toggle=true cannot be posted with privacy_level=SELF_ONLY",
      notes.length > 0
        ? "PR（タイアップ）投稿は非公開にできませんが、アプリが監査前のため非公開でしか投稿できません。監査完了まで mode=inbox を使ってください"
        : "PR（タイアップ）投稿は非公開(SELF_ONLY)にできません。他の公開範囲を選んでください",
    );
  }

  const common = {
    privacy_level: privacyLevel,
    disable_comment: args.disable_comment ?? false,
    brand_content_toggle: args.brand_content_toggle ?? false,
    brand_organic_toggle: args.brand_organic_toggle ?? false,
  };

  if (args.media_type === "video") {
    return {
      path: "/v2/post/publish/video/init/",
      body: {
        post_info: {
          ...common,
          ...(args.title !== undefined ? { title: args.title } : {}),
          disable_duet: args.disable_duet ?? false,
          disable_stitch: args.disable_stitch ?? false,
          is_aigc: args.is_aigc ?? false,
        },
        source_info: { source: "PULL_FROM_URL", video_url: urls[0] },
      },
      privacyLevel,
      notes,
    };
  }

  return {
    path: "/v2/post/publish/content/init/",
    body: {
      post_mode: "DIRECT_POST",
      media_type: "PHOTO",
      is_aigc: args.is_aigc ?? false,
      post_info: { ...common, ...photoText(args) },
      source_info: photoSource(args, urls),
    },
    privacyLevel,
    notes,
  };
}

function planInbox(args: PostCreateArgs, urls: string[]): PlannedPost {
  const notes: string[] = [];
  if (args.privacy_level || args.disable_comment !== undefined || args.disable_duet !== undefined || args.disable_stitch !== undefined) {
    notes.push("inboxモードでは公開範囲・コメント等の設定はTikTokアプリでユーザーが行うため、privacy_level / disable_* は送信していません");
  }

  if (args.media_type === "video") {
    if (args.title || args.description) {
      notes.push("inboxモードの動画ではキャプションを送れません。TikTokアプリで投稿するときに入力してください");
    }
    return { path: "/v2/post/publish/inbox/video/init/", body: { source_info: { source: "PULL_FROM_URL", video_url: urls[0] } }, notes };
  }

  return {
    path: "/v2/post/publish/content/init/",
    body: {
      post_mode: "MEDIA_UPLOAD",
      media_type: "PHOTO",
      ...(args.is_aigc !== undefined ? { is_aigc: args.is_aigc } : {}),
      post_info: photoText(args),
      source_info: photoSource(args, urls),
    },
    notes,
  };
}

function photoText(args: PostCreateArgs): Record<string, string> {
  return {
    ...(args.title !== undefined ? { title: args.title } : {}),
    ...(args.description !== undefined ? { description: args.description } : {}),
  };
}

function photoSource(args: PostCreateArgs, urls: string[]): Record<string, unknown> {
  return { source: "PULL_FROM_URL", photo_images: urls, photo_cover_index: args.photo_cover_index ?? 0 };
}
