/**
 * 投稿画面の入力 → ツール呼び出し（tiktok.post.create または vaixio.post.schedule）への変換。
 * 画面から切り離した純粋関数にしてテストしやすくしている。仕様: specs/dashboard-post.md
 */
export type PostMode = "inbox" | "direct";

export interface TikTokPostInput {
  videoUrl: string;
  mode: PostMode;
  title: string;
  privacyLevel: string;
  /** <input type="datetime-local"> の値（ブラウザの現地時刻）。空なら今すぐ投稿 */
  scheduledAt: string;
  /** TikTokのガイドラインにより、操作の許可はすべて既定でOFF（ユーザーが自分でONにする） */
  allowComment: boolean;
  allowDuet: boolean;
  allowStitch: boolean;
  /** 「商業目的のコンテンツ」申告。ONなら yourBrand / brandedContent の少なくとも一方が必要 */
  commercial: boolean;
  yourBrand: boolean;
  brandedContent: boolean;
  /** プレビューで読み取った動画の長さ（秒）。読めていなければ undefined */
  videoDurationSec?: number;
}

/** TikTokのガイドラインで指定された、商業コンテンツの種類が未選択のときの説明文。 */
export const COMMERCIAL_INCOMPLETE_HINT = "自分の宣伝か、第三者の宣伝か（または両方か）を選ぶ必要があります。";
/** ブランドコンテンツ選択時に「自分のみ」が選べない理由（ガイドライン指定の文言）。 */
export const BRANDED_NOT_PRIVATE_HINT = "ブランドコンテンツは非公開（自分のみ）に設定できません。";

/** 商業コンテンツをONにしたのに種類を選んでいない（このとき投稿ボタンは押せない）。 */
export function isCommercialIncomplete(input: TikTokPostInput): boolean {
  return input.mode === "direct" && input.commercial && !input.yourBrand && !input.brandedContent;
}

/** 動画がアカウントの投稿可能な長さを超えている。 */
export function isTooLong(input: TikTokPostInput, maxDurationSec?: number): boolean {
  return input.videoDurationSec !== undefined && maxDurationSec !== undefined && input.videoDurationSec > maxDurationSec;
}

export const EMPTY_INPUT: TikTokPostInput = {
  videoUrl: "",
  mode: "inbox",
  title: "",
  privacyLevel: "",
  scheduledAt: "",
  allowComment: false,
  allowDuet: false,
  allowStitch: false,
  commercial: false,
  yourBrand: false,
  brandedContent: false,
};

export const PRIVACY_LABELS: Record<string, string> = {
  PUBLIC_TO_EVERYONE: "全員に公開",
  MUTUAL_FOLLOW_FRIENDS: "相互フォローの友達",
  FOLLOWER_OF_CREATOR: "フォロワー",
  SELF_ONLY: "自分のみ（非公開）",
};

export const MODE_LABELS: Record<PostMode, string> = {
  inbox: "下書きとしてTikTokアプリへ送る",
  direct: "直接投稿する",
};

export interface ToolRequest {
  tool: string;
  args: Record<string, unknown>;
}

/** 入力の問題を日本語で返す。問題なければ undefined。 */
export function validateInput(input: TikTokPostInput, now: Date = new Date(), maxDurationSec?: number): string | undefined {
  if (!input.videoUrl.trim()) return "動画を指定してください（ファイルを選んだ場合は、送り終わるまでお待ちください）";
  if (!/^https:\/\/\S+$/.test(input.videoUrl.trim())) return "動画URLを https:// から始まる形で入力してください";
  if (isTooLong(input, maxDurationSec)) {
    return `動画が長すぎます（${Math.round(input.videoDurationSec ?? 0)}秒）。このアカウントで投稿できるのは${maxDurationSec}秒までです`;
  }
  if (input.mode === "direct" && !input.privacyLevel) return "直接投稿では公開範囲を選んでください";
  if (isCommercialIncomplete(input)) return COMMERCIAL_INCOMPLETE_HINT;
  if (input.mode === "direct" && input.brandedContent && input.privacyLevel === "SELF_ONLY") {
    return BRANDED_NOT_PRIVATE_HINT;
  }
  if (input.scheduledAt) {
    const at = new Date(input.scheduledAt);
    if (Number.isNaN(at.getTime())) return "予約日時の形式が正しくありません";
    if (at.getTime() <= now.getTime()) return "予約日時は未来の日時にしてください";
  }
  return undefined;
}

/** 画面で選んだ動画は長い一時URLになるので、確認画面や一覧では元のファイル名を出す。 */
export function uploadedVideoName(url: string): string | undefined {
  const name = /\/media\/video\/[A-Za-z0-9_-]{43}\/([^/?#]+)$/.exec(url)?.[1];
  try {
    return name && decodeURIComponent(name);
  } catch {
    return name;
  }
}

export function buildTikTokRequest(input: TikTokPostInput, dryRun: boolean): ToolRequest {
  const postArgs: Record<string, unknown> = {
    mode: input.mode,
    media_type: "video",
    video_url: input.videoUrl.trim(),
    ...(input.title.trim() ? { title: input.title.trim() } : {}),
    ...(input.mode === "direct" ? directOptions(input) : {}),
  };

  if (input.scheduledAt) {
    return {
      tool: "vaixio.post.schedule",
      args: {
        tool_name: "tiktok.post.create",
        args: postArgs,
        scheduled_at: new Date(input.scheduledAt).toISOString(),
        dry_run: dryRun,
      },
    };
  }
  return { tool: "tiktok.post.create", args: { ...postArgs, dry_run: dryRun } };
}

/** 直接投稿のときだけTikTokに渡す設定（下書きではアプリ側で設定する）。 */
function directOptions(input: TikTokPostInput): Record<string, unknown> {
  return {
    privacy_level: input.privacyLevel,
    disable_comment: !input.allowComment,
    disable_duet: !input.allowDuet,
    disable_stitch: !input.allowStitch,
    brand_organic_toggle: input.commercial && input.yourBrand,
    brand_content_toggle: input.commercial && input.brandedContent,
  };
}

/** 投稿ボタンの近くに出す同意文言の種類（TikTokの規約へのリンクを出し分ける）。 */
export function consentKind(input: TikTokPostInput): "music" | "branded" {
  return input.commercial && input.brandedContent ? "branded" : "music";
}
