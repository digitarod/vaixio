import type { CustomerFeature } from "../../api/admin";

export const FEATURES: Array<{ id: CustomerFeature; label: string; description: string }> = [
  { id: "instagram", label: "Instagram", description: "写真の投稿" },
  { id: "google_business_profile", label: "Googleビジネスプロフィール", description: "投稿・写真・口コミ" },
  { id: "line", label: "LINE", description: "スタッフがLINEで送った写真を投稿。InstagramかGoogleか、LINE予約か、AIの自動応答と一緒に選びます" },
  { id: "review_reply", label: "口コミの返信", description: "新しい口コミをLINEで知らせ、AIの案で返信。LINEとGoogleも必要です" },
  { id: "reservation", label: "LINE予約", description: "お客様がLINEで予約し、Googleカレンダーに登録。LINEも必要です" },
  { id: "notion", label: "Notion", description: "予約の記録と、メニューや資料の読み込み。LINE予約かAIの自動応答も必要です" },
  { id: "ai_answer", label: "AIの自動応答", description: "LINEに届いた質問に、お店の資料をもとに回答。LINEも必要です" },
  { id: "schedule", label: "予約投稿", description: "日時を指定した投稿" },
  { id: "facebook_page", label: "Facebookページ", description: "ページへの投稿" },
  { id: "tiktok", label: "TikTok", description: "動画・写真の投稿" },
];

const PLATFORM_LABELS: Record<string, string> = Object.fromEntries(FEATURES.map((f) => [f.id, f.label]));

export function featureLabel(id: string): string {
  return PLATFORM_LABELS[id] ?? id;
}
