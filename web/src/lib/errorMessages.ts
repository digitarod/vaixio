/**
 * バックエンドが返す error コードを、ユーザー向けの日本語文言に変換する。
 * 400系のバリデーションエラーはバックエンド側で既に日本語文になっているため
 * (例: "パスワードは10文字以上にしてください")、辞書に無いものはそのまま表示する。
 */
const KNOWN_ERRORS: Record<string, string> = {
  INVITE_INVALID: "この招待リンクは無効か、期限切れ・使用済みです。担当者に新しい招待リンクを依頼してください",
  EMAIL_TAKEN: "このメールアドレスは既に登録されています",
  INVALID_CREDENTIALS: "メールアドレスまたはパスワードが正しくありません",
  unauthorized: "セッションの有効期限が切れました。もう一度ログインしてください",
  LINE_TOKEN_INVALID: "チャネルアクセストークンが正しくありません。LINE Developersで発行し直して、もう一度貼り付けてください",
  LINE_SECRET_MISMATCH: "チャネルシークレットが正しくありません。アクセストークンと同じチャネルのものか確認してください",
  LINE_WEBHOOK_UNREACHABLE: "LINEからVAIXIOへの接続を確認できませんでした。時間をおいて、もう一度お試しください",
  API_TOKEN_LIMIT: "発行できるトークンの数が上限です。使っていないものを停止してください",
  API_UNAVAILABLE: "処理できませんでした。時間をおいて、もう一度お試しください",
  LINE_PASSWORD_WRONG: "パスワードが正しくありません",
  LINE_PASSWORD_UNSET: "Googleでログインしているアカウントでは、キーの全体を表示できません",
  LINE_REVEAL_LIMIT: "パスワードの確認に続けて失敗したため、表示を止めています。15分ほどおいて、もう一度お試しください",
  LINE_FORWARD_URL_INVALID: "このURLには転送できません。https:// で始まる、ほかのサービスのURLを入力してください（ポート番号やIPアドレスは使えません）",
  LINE_FORWARD_LIMIT: "転送先は5件までです。使っていないものを削除してください",
  LINE_FORWARD_DUPLICATE: "同じURLの転送先が既にあります",
  LINE_FORWARD_NOT_FOUND: "この転送先は既に削除されています。画面を読み込み直してください",
  LINE_NOT_CONNECTED: "先にLINE公式アカウントのキーを登録してください",
  LINE_UNAVAILABLE: "LINEの設定を処理できませんでした。時間をおいて、もう一度お試しください",
  RESERVATION_CANCEL_FAILED: "予約を取り消せませんでした。予約は残っています。Googleカレンダーの連携を確かめて、もう一度お試しください",
  RESERVATION_UNAVAILABLE: "LINE予約を処理できませんでした。時間をおいて、もう一度お試しください",
  ANSWER_LIMIT: "今日か今月の回数の上限になりました",
  ANSWER_FAILED: "AIから答えを受け取れませんでした。時間をおいて、もう一度お試しください",
  ANSWER_UNAVAILABLE: "自動応答を処理できませんでした。時間をおいて、もう一度お試しください",
  NOT_ALLOWED: "この契約では利用できません。担当者にお問い合わせください",
  AUTH_EXPIRED: "サービスが未連携か、連携の期限が切れています。「連携サービス」から連携してください",
  UPSTREAM_DOWN: "相手側のサービスに接続できませんでした。時間をおいて、もう一度お試しください",
  CUSTOMER_SUSPENDED: "現在、このお店の利用は停止されています",
  INVALID_INPUT: "入力内容を確認してください",
  NOT_FOUND: "見つかりませんでした。画面を再読み込みしてください",
  MANAGED_BY_CONFIG: "このお店は設定ファイルで管理しているため、画面からは変更できません",
  OWN_CUSTOMER: "自分が所属するお店は停止できません",
  ADMIN_UNAVAILABLE: "処理できませんでした。時間をおいて、もう一度お試しください",
  RATE_LIMITED: "投稿先の回数制限に達しました。時間をおいて、もう一度お試しください",
  PHOTO_TOO_LARGE: "写真が大きすぎます。10MBまでの写真を選んでください",
  VIDEO_TOO_LARGE: "動画が大きすぎます。200MBまでの動画を選んでください",
  VIDEO_UNSUPPORTED: "この形式の動画は使えません。MP4かMOVの動画を選んでください",
  VIDEO_STORAGE_FULL: "預かれる動画の合計（3GB）を超えました。予約中の動画が投稿されてから、もう一度お試しください",
  VIDEO_OFFSET_MISMATCH: "動画の送信が途中で乱れました。もう一度動画を選んでください",
  UNKNOWN_ERROR: "エラーが発生しました。時間をおいて再度お試しください",
};

export function translateApiError(code: string): string {
  return KNOWN_ERRORS[code] ?? code;
}
