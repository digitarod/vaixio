import type { LineDraftMedia } from "../../core/db/repositories/line-post-drafts.js";
import type { LineInboundConfig } from "../../core/domain/schemas.js";
import type { PublishResult } from "./line-publish.js";

/**
 * スタッフに返すLINEメッセージの文面（specs/line-image-crosspost.md §5〜§7・§10）。
 * 文面だけを集めたファイル。状態遷移は line-flow.ts。
 */
export const MAX_IMAGES = 10;
export const INSTAGRAM_CAPTION_MAX = 2200;
export const GBP_SUMMARY_MAX = 1500;
const IG_MIN_RATIO = 4 / 5;
const IG_MAX_RATIO = 1.91;

export interface QuickReply {
  label: string;
  postback_data?: string;
  text?: string;
}

export const postback = {
  post: (id: string) => `vaixio:post:${id}`,
  cancel: (id: string) => `vaixio:cancel:${id}`,
  noCaption: (id: string) => `vaixio:nocaption:${id}`,
};

export function parsePostback(data: string): { action: "post" | "cancel" | "nocaption"; draftId: string } | undefined {
  const match = /^vaixio:(post|cancel|nocaption):([0-9a-f-]{36})$/.exec(data);
  return match ? { action: match[1] as "post" | "cancel" | "nocaption", draftId: match[2] } : undefined;
}

export function captionPrompt(draftId: string, count: number): { message: string; quick_reply: QuickReply[] } {
  return {
    message: `写真を${count}枚受け取りました。\n投稿文（キャプション）をこのトークに送ってください。`,
    quick_reply: [
      { label: "キャプションなし", postback_data: postback.noCaption(draftId), text: "キャプションなしで進む" },
      { label: "やめる", postback_data: postback.cancel(draftId), text: "やめる" },
    ],
  };
}

/** 文字数超過など、投稿できない理由。問題なければ undefined。 */
export function captionProblem(caption: string, config: LineInboundConfig): string | undefined {
  const length = [...caption].length;
  if (config.targets.includes("instagram") && length > INSTAGRAM_CAPTION_MAX) {
    return `投稿文が長すぎます（${length}文字）。Instagramは${INSTAGRAM_CAPTION_MAX}文字までです。短くして送り直してください。`;
  }
  if (config.targets.includes("google_business_profile") && length > GBP_SUMMARY_MAX) {
    return `投稿文が長すぎます（${length}文字）。Googleビジネスプロフィールは${GBP_SUMMARY_MAX}文字までです。短くして送り直してください。`;
  }
  return undefined;
}

export function confirmMessage(
  draftId: string,
  media: LineDraftMedia[],
  caption: string,
  config: LineInboundConfig,
): { message: string; quick_reply: QuickReply[] } {
  const lines = ["この内容で投稿します。よろしいですか？", "", "■ 投稿先", ...targetLines(media.length, caption, config)];
  lines.push("", "■ 投稿文", caption === "" ? "（なし）" : caption);
  const warnings = aspectWarnings(media, config);
  if (warnings.length > 0) lines.push("", ...warnings);
  return {
    message: truncate(lines.join("\n"), 5000),
    quick_reply: [
      { label: "投稿する", postback_data: postback.post(draftId), text: "投稿する" },
      { label: "やめる", postback_data: postback.cancel(draftId), text: "やめる" },
    ],
  };
}

function targetLines(count: number, caption: string, config: LineInboundConfig): string[] {
  const lines: string[] = [];
  if (config.targets.includes("instagram")) {
    lines.push(`・Instagram：写真${count}枚${count >= 2 ? "（カルーセル投稿）" : ""}`);
  }
  if (config.targets.includes("google_business_profile")) {
    if (caption === "") lines.push(`・Googleビジネスプロフィール：投稿文が無いため投稿は作らず、写真${count}枚をGoogleマップのお店の「写真」に追加`);
    else if (count === 1) lines.push("・Googleビジネスプロフィール：写真1枚で投稿");
    else lines.push(`・Googleビジネスプロフィール：1枚目を投稿文と一緒に投稿。残り${count - 1}枚はGoogleマップのお店の「写真」に追加（Googleの投稿に付けられる写真は1枚のため）`);
  }
  return lines;
}

function aspectWarnings(media: LineDraftMedia[], config: LineInboundConfig): string[] {
  if (!config.targets.includes("instagram")) return [];
  const bad = media
    .map((m, i) => ({ n: i + 1, ratio: m.width && m.height ? m.width / m.height : undefined }))
    .filter((m) => m.ratio !== undefined && (m.ratio < IG_MIN_RATIO - 0.005 || m.ratio > IG_MAX_RATIO + 0.005));
  if (bad.length === 0) return [];
  return [
    `⚠ ${bad.map((b) => `${b.n}枚目`).join("・")}は縦横比がInstagramの範囲（縦4:5〜横1.91:1）外のため、Instagramへの投稿が失敗する可能性があります。`,
  ];
}

export const TOO_MANY_IMAGES = `写真は1回の投稿につき${MAX_IMAGES}枚までです。${MAX_IMAGES + 1}枚目以降は追加していません。`;
export const VIDEO_NOT_SUPPORTED = "動画には対応していません。写真（JPEG/PNG）を送ってください。";
export const REGISTERED = "登録しました。このトークに写真を送ると投稿できます。";
export const NO_TARGETS = "投稿先がまだ設定されていません。VAIXIOの「LINE設定」で投稿先を選んでください。";
export const DRAFT_GONE = "この投稿はすでに処理済みか、期限切れです。もう一度写真から送ってください。";
export const CANCELLED = "取り消しました。写真は削除しました。";
export const POSTING = "投稿しています。完了したらお知らせします。";

const TARGET_LABELS: Record<string, string> = {
  instagram: "Instagram",
  google_business_profile: "Googleビジネスプロフィール（投稿）",
  google_business_profile_photos: "Googleビジネスプロフィール（写真追加）",
};

export const ERROR_LABELS: Record<string, string> = {
  AUTH_EXPIRED: "連携の有効期限切れ・未連携です。管理者に連携のやり直しを依頼してください",
  RATE_LIMITED: "回数制限にかかりました。しばらくしてから送り直してください",
  INVALID_INPUT: "写真または投稿文が受け付けられませんでした",
  UPSTREAM_DOWN: "相手側のサービスで障害が起きています。しばらくしてから送り直してください",
  NOT_ALLOWED: "この機能が契約で有効になっていません。管理者に連絡してください",
  UNKNOWN: "原因不明のエラーです。管理者に連絡してください",
};

export function resultMessage(results: PublishResult[]): string {
  const lines = ["投稿結果をお知らせします。", ""];
  for (const r of results) {
    const label = TARGET_LABELS[r.target] ?? r.target;
    const detail = r.ok ? (r.message ?? "投稿しました") : `失敗（${ERROR_LABELS[r.error_code ?? "UNKNOWN"] ?? ERROR_LABELS.UNKNOWN}）`;
    lines.push(`・${label}：${detail}`);
    // LINEは本文のURLをそのまま押せるリンクにする。
    if (r.ok && r.url) lines.push(r.url);
  }
  // 残りの写真が投稿の中に見当たらず迷わないよう、載った場所を補足する。
  if (results.some((r) => r.target === "google_business_profile_photos" && r.ok)) {
    const hasPost = results.some((r) => r.target === "google_business_profile" && r.ok);
    lines.push("", `※${hasPost ? "追加した写真は、Googleの投稿の中には表示されません。" : ""}お店の「写真」に表示されるまで時間がかかることがあります。`);
  }
  return lines.join("\n");
}

function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}
