import { z } from "zod";

/**
 * §6.3 エラー分類（taxonomy）。外部APIの雑多なエラーは必ずこれに正規化してから返す。
 */
export const ErrorCode = z.enum([
  "AUTH_EXPIRED",
  "RATE_LIMITED",
  "INVALID_INPUT",
  "UPSTREAM_DOWN",
  "NOT_ALLOWED",
  "UNKNOWN",
]);
export type ErrorCode = z.infer<typeof ErrorCode>;

export const ToolError = z.object({
  code: ErrorCode,
  message: z.string(),
  retriable: z.boolean(),
  hint: z.string(),
});
export type ToolError = z.infer<typeof ToolError>;

export const ToolDefinition = z.object({
  name: z.string(),
  description: z.string(),
  inputSchema: z.record(z.string(), z.unknown()),
  destructive: z.boolean().default(false),
  /** VAIXIOの決まった流れの中だけで使うツール。MCP/REST・予約投稿・再実行からは見えず、呼べない */
  internal: z.boolean().optional(),
});
export type ToolDefinition = z.infer<typeof ToolDefinition>;

export const ConnectorAuth = z.object({
  type: z.string(),
});
export type ConnectorAuth = z.infer<typeof ConnectorAuth>;

export const ConnectorManifest = z.object({
  platform: z.string(),
  version: z.string(),
  tools: z.array(ToolDefinition),
  auth: ConnectorAuth,
});
export type ConnectorManifest = z.infer<typeof ConnectorManifest>;

/**
 * connectors/<name>/manifest.json のオンディスク形式（§4.1）。
 * inputSchema はファイル参照。registry がこれを解決して {@link ConnectorManifest} に変換する。
 */
export const RawToolDefinition = z.object({
  name: z.string(),
  description: z.string(),
  inputSchema: z.string(),
  destructive: z.boolean().default(false),
  internal: z.boolean().optional(),
});
export type RawToolDefinition = z.infer<typeof RawToolDefinition>;

export const RawConnectorManifest = z.object({
  platform: z.string(),
  version: z.string(),
  tools: z.array(RawToolDefinition),
  auth: ConnectorAuth,
});
export type RawConnectorManifest = z.infer<typeof RawConnectorManifest>;

/**
 * コネクタ呼び出しの結果。core と connector の境界 DTO。
 */
export const ToolInvocationResult = z.union([
  z.object({ ok: z.literal(true), data: z.unknown() }),
  z.object({ ok: z.literal(false), error: ToolError }),
]);
export type ToolInvocationResult = z.infer<typeof ToolInvocationResult>;

export const ConfirmPolicy = z.enum(["dry_run_first", "none"]);
export type ConfirmPolicy = z.infer<typeof ConfirmPolicy>;

/**
 * LINEで受け取った画像をInstagram/GBPへ投稿する機能の顧客設定（specs/line-image-crosspost.md）。
 * セクションが無い顧客ではLINE Webhookは存在しないのと同じ扱い。
 */
export const LineCrosspostTarget = z.enum(["instagram", "google_business_profile"]);
export type LineCrosspostTarget = z.infer<typeof LineCrosspostTarget>;

export const LineInboundConfig = z
  .object({
    allowed_senders: z.array(z.string().min(1)).default([]),
    targets: z.array(LineCrosspostTarget).min(1),
    google_business_profile: z.object({ account_id: z.string().min(1), location_id: z.string().min(1) }).optional(),
    confirm: z.enum(["line", "none"]).default("line"),
  })
  .refine((v) => !v.targets.includes("google_business_profile") || v.google_business_profile !== undefined, {
    message: "targets に google_business_profile を含む場合は google_business_profile.account_id/location_id が必須です",
  });
export type LineInboundConfig = z.infer<typeof LineInboundConfig>;

/** 管理者画面でお店ごとに選ぶ機能（specs/admin-console.md §3）。 */
export const CustomerFeature = z.enum(["instagram", "google_business_profile", "facebook_page", "tiktok", "line", "schedule", "review_reply", "reservation", "notion", "ai_answer"]);
export type CustomerFeature = z.infer<typeof CustomerFeature>;

/**
 * customers/<name>/config.yaml の形。顧客専用MCPサーバーの実体。
 */
export const CustomerConfig = z.object({
  customer: z.string(),
  /** 画面に出す店名。顧客ID(customer)とは独立に変更できる（specs/customer-access.md §3）。 */
  display_name: z.string().min(1).optional(),
  mcp_path: z.string(),
  allowed_tools: z.array(z.string()),
  credentials: z.record(z.string(), z.string()).default({}),
  confirm_policy: z.object({
    destructive: ConfirmPolicy,
  }),
  audit: z.boolean().default(true),
  line_inbound: LineInboundConfig.optional(),
});
export type CustomerConfig = z.infer<typeof CustomerConfig>;

/**
 * OAuthで顧客が自己連携したプラットフォームアカウントのトークン記録。
 * 顧客がGraph APIトークンを直接扱わずに済むよう、auth-vaultのtoken-storeが暗号化保存する。
 */
export const OAuthTokenRecord = z.object({
  platform: z.string(),
  customer: z.string(),
  accessToken: z.string(),
  // Instagramの長期トークンはrefresh_token方式ではないためoptional。
  // Googleのようにアクセストークンが短命(数十分〜1時間)でrefresh_token前提のプラットフォーム用。
  refreshToken: z.string().optional(),
  accountId: z.string(),
  accountName: z.string().optional(),
  // 今のアクセストークンを取得した時刻。自動更新のたびに変わるため、連携した日には使えない。
  obtainedAt: z.string(),
  // 本人が連携した時刻。自動更新では変えない。この項目ができる前の連携には無い。
  connectedAt: z.string().optional(),
  expiresAt: z.string().nullable(),
});
export type OAuthTokenRecord = z.infer<typeof OAuthTokenRecord>;

/**
 * §6.1 全リクエストに付与する trace 付き構造化ログの1行。
 */
export const LogEntry = z.object({
  ts: z.string(),
  trace_id: z.string(),
  customer: z.string().optional(),
  tool: z.string().optional(),
  phase: z.string(),
  latency_ms: z.number().optional(),
  error_code: ErrorCode.nullable().optional(),
  message: z.string().optional(),
});
export type LogEntry = z.infer<typeof LogEntry>;

/**
 * §5 監査ログ1行。「AIに何をさせたか」を顧客に提示できる形。
 */
export const AuditEntry = z.object({
  ts: z.string(),
  customer: z.string(),
  trace_id: z.string(),
  tool: z.string(),
  args_digest: z.string(),
  result: z.enum(["ok", "error"]),
  latency_ms: z.number(),
  dry_run: z.boolean(),
});
export type AuditEntry = z.infer<typeof AuditEntry>;
