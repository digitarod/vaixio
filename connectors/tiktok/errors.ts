import type { ErrorCode, ToolError, ToolInvocationResult } from "../../core/domain/schemas.js";
import { reconnectPath } from "./token.js";

/**
 * TikTok APIの応答 `{data, error: {code, message, log_id}}` を error-taxonomy の6値に正規化する
 * （specs/tiktok-connector.md「エラーの正規化」）。log_idはTikTokへの問い合わせに必要なので必ずmessageに含める。
 */
type Rule = { code: ErrorCode; hint: (customer: string, apiMessage: string) => string };

const RULES: Record<string, Rule> = {
  access_token_invalid: { code: "AUTH_EXPIRED", hint: (c) => `TikTokの連携が切れています。${reconnectPath(c)} をブラウザで開いて連携し直してください` },
  scope_not_authorized: {
    code: "AUTH_EXPIRED",
    hint: (c) => `必要な権限(user.info.basic, video.publish, video.upload)が許可されていません。${reconnectPath(c)} から全ての権限を許可して連携し直してください`,
  },
  rate_limit_exceeded: { code: "RATE_LIMITED", hint: () => "TikTok APIのレート制限です。投稿の初期化は1トークンにつき1分6回までのため、1分以上空けて再試行してください" },
  spam_risk_too_many_posts: { code: "RATE_LIMITED", hint: () => "このアカウントの1日の投稿上限（目安15件、全アプリ共通）に達しました。翌日に再試行してください" },
  spam_risk_too_many_pending_share: { code: "RATE_LIMITED", hint: () => "受信箱の未処理の下書きが上限（24時間で5件）に達しました。TikTokアプリで下書きを投稿/削除してから再試行してください" },
  reached_active_user_cap: { code: "RATE_LIMITED", hint: () => "このTikTokアプリの1日の投稿ユーザー数上限に達しました（監査前は5人）。翌日に再試行してください" },
  unaudited_client_can_only_post_to_private_accounts: {
    code: "NOT_ALLOWED",
    hint: () => "VAIXIOのTikTokアプリが監査前のため、投稿先のTikTokアカウントを非公開設定にする必要があります",
  },
  spam_risk_user_banned_from_posting: { code: "NOT_ALLOWED", hint: () => "TikTok側でこのアカウントの投稿が制限されています。TikTokアプリで状態を確認してください" },
  app_version_check_failed: { code: "NOT_ALLOWED", hint: () => "下書き送信にはTikTokアプリ31.8以上が必要です。アプリを更新してから再試行してください" },
  url_ownership_unverified: {
    code: "INVALID_INPUT",
    hint: () => "メディアURLのドメイン/URLプレフィックスがTikTok Developer Portalで所有確認されていません。所有確認済みのメディア置き場にアップロードしてからURLを渡してください",
  },
  privacy_level_option_mismatch: { code: "INVALID_INPUT", hint: () => "privacy_level が投稿者の選べる公開範囲に含まれていません。tiktok.creator.info の privacyLevelOptions を確認してください" },
  invalid_publish_id: { code: "INVALID_INPUT", hint: () => "publish_id が不正です。tiktok.post.create の返り値の publish_id を指定してください" },
  token_not_authorized_for_specified_publish_id: { code: "INVALID_INPUT", hint: () => "この publish_id は連携中のアカウントの投稿ではありません" },
  invalid_param: { code: "INVALID_INPUT", hint: (_c, m) => `TikTokが引数を拒否しました: ${m}` },
};

export function normalizeTikTokError(
  status: number,
  body: unknown,
  customer: string,
): ToolError {
  const err = (body as { error?: { code?: unknown; message?: unknown; log_id?: unknown; logid?: unknown } } | undefined)?.error;
  const apiCode = typeof err?.code === "string" ? err.code : "";
  const apiMessage = typeof err?.message === "string" ? err.message : "";
  const logId = String(err?.log_id ?? err?.logid ?? "");
  const message = `tiktok api error (${status}) ${apiCode}: ${apiMessage} log_id=${logId}`;

  const rule = RULES[apiCode];
  if (rule) {
    return { code: rule.code, message, retriable: rule.code === "RATE_LIMITED", hint: rule.hint(customer, apiMessage) };
  }
  if (status >= 500) {
    return { code: "UPSTREAM_DOWN", message, retriable: true, hint: "TikTok側の障害の可能性があります。時間を空けて再試行し、vaixio.connector.smoke で疎通を確認してください" };
  }
  return {
    code: "UNKNOWN",
    message,
    retriable: false,
    hint: `未分類のTikTokエラーです。log_id=${logId} を添えてTikTokに問い合わせるか、fixture化してtaxonomyへの追加を検討してください`,
  };
}

export function invalidInput(message: string, hint: string): ToolInvocationResult {
  return { ok: false, error: { code: "INVALID_INPUT", message, retriable: false, hint } };
}

/** api.ts が投げる正規化済みエラー。adapterで捕まえて ToolInvocationResult に変換する。 */
export class TikTokToolError extends Error {
  constructor(readonly toolError: ToolError) {
    super(toolError.message);
  }
}
