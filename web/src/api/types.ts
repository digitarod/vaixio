// バックエンド (interfaces/dashboard-api) が返す JSON の形。契約は固定されており
// フロントエンド側からは変更しない。 §契約: CLAUDE.md 記載の dashboard-api を参照。

export interface MeResponse {
  email: string;
  customerSlug: string | undefined;
  /** 画面に出す店名（未設定なら顧客ID） */
  customerName?: string;
  /** LINEからの投稿が契約に含まれるか（含まれない顧客にはメニューを出さない） */
  lineAvailable?: boolean;
  /** LINE予約が契約に含まれるか */
  reservationAvailable?: boolean;
  answerAvailable?: boolean;
  /** 契約に含まれ、連携ボタンを出すサービス */
  connectable?: string[];
  /** 運営者（specs/admin-console.md §1） */
  isAdmin?: boolean;
}

export interface Connection {
  platform: string;
  /** 連携先のサービスでのアカウントのID(秘密ではない) */
  accountId?: string;
  accountName?: string;
  /** 本人が連携した時刻。記録を始める前の連携では null */
  connectedAt?: string | null;
  expiresAt: string | null;
  /** trueならアクセストークンはサーバーが自動更新する(expiresAtは連携の期限ではない) */
  autoRefresh?: boolean;
}

export interface ConnectionsResponse {
  connections: Connection[];
}

export interface AuditEvent {
  id: number;
  toolName: string;
  argsDigest: string;
  result: string;
  dryRun: boolean;
  latencyMs: string;
  occurredAt: string;
}

export interface AuditResponse {
  events: AuditEvent[];
}

export interface ApiErrorBody {
  error: string;
}
