import { resolveCredential } from "../auth-vault/index.js";
import { openSecret, sealSecret } from "../auth-vault/secret-box.js";
import { findLineSettings, type LineSettings, listLineSenders } from "../db/repositories/line-settings.js";
import type { LineInboundConfig } from "../domain/schemas.js";
import { loadCustomerConfig } from "./customer-config.js";
import { getStatelessLineToken } from "./line-token.js";

/**
 * 顧客のLINE設定を「画面で保存した設定（DB）→ 無ければ config.yaml」の順で解決する唯一の入口
 * （specs/dashboard-line-settings.md §2）。DB障害時は従来設定に戻さず例外を投げる
 * （画面で外した送信者や解除した連携が復活しないように）。
 */
export interface LineConnection {
  managedBy: "dashboard" | "config";
  /** 画面の設定の場合のみ */
  customerId?: string;
  /** トークンを自動で発行する方式の場合のみ（specs/line-easy-connect.md） */
  channelId?: string;
  /** 投稿の受け付け設定。画面で投稿先をまだ選んでいない場合は undefined */
  inbound?: LineInboundConfig;
  allowedSenders: string[];
  /** 復号・環境変数の解決に失敗したら例外 */
  channelSecret(): string;
}

type SecretKind = "channel_secret" | "access_token";
const contextOf = (customerId: string, kind: SecretKind): string => `line:${customerId}:${kind}`;

export function sealLineSecret(customerId: string, kind: SecretKind, value: string): string {
  return sealSecret(value, contextOf(customerId, kind));
}

/** DATABASE_URL 自体が無い環境（MCPのみの運用・テスト）は、画面の設定が存在しないものとして扱う。 */
async function findDashboardSettings(slug: string): Promise<LineSettings | undefined> {
  return process.env.DATABASE_URL ? findLineSettings(slug) : undefined;
}

export async function loadLineConnection(slug: string): Promise<LineConnection | undefined> {
  const config = await loadCustomerConfig(slug);
  if (!config) return undefined;

  const settings = await findDashboardSettings(slug);
  if (settings) {
    const secret = settings.channelSecretEnc;
    if (!secret) return undefined;
    const allowedSenders = (await listLineSenders(settings.customerId)).map((s) => s.userId);
    return {
      managedBy: "dashboard",
      customerId: settings.customerId,
      channelId: settings.channelId ?? undefined,
      inbound: toInbound(settings, allowedSenders),
      allowedSenders,
      channelSecret: () => openSecret(secret, contextOf(settings.customerId, "channel_secret")),
    };
  }

  if (!config.line_inbound) return undefined;
  return {
    managedBy: "config",
    inbound: config.line_inbound,
    allowedSenders: config.line_inbound.allowed_senders,
    channelSecret: () => resolveCredential(config.credentials.line_channel_secret ?? `vault://${slug}/line_channel_secret`),
  };
}

/** LINEコネクタが使うチャネルアクセストークン。チャネルIDがあれば自動で発行し、無ければ保存した長期トークンを使う。 */
export async function resolveLineAccessToken(slug: string): Promise<string> {
  let settings: LineSettings | undefined;
  try {
    settings = await findDashboardSettings(slug);
  } catch (err) {
    throw Object.assign(new Error("LINE設定をデータベースから読み込めません", { cause: err }), { status: 503 });
  }
  if (!settings) return resolveCredential(`vault://${slug}/line`);
  const { customerId, channelId, channelSecretEnc, accessTokenEnc } = settings;
  if (channelId && channelSecretEnc) {
    return getStatelessLineToken(channelId, openSecret(channelSecretEnc, contextOf(customerId, "channel_secret")));
  }
  if (!accessTokenEnc) {
    throw Object.assign(new Error("LINEが連携されていません（ダッシュボードの「LINE設定」で登録してください）"), { status: 401 });
  }
  return openSecret(accessTokenEnc, contextOf(customerId, "access_token"));
}

function toInbound(settings: LineSettings, allowedSenders: string[]): LineInboundConfig | undefined {
  if (settings.targets.length === 0) return undefined;
  const location = settings.googleLocation;
  return {
    allowed_senders: allowedSenders,
    targets: settings.targets,
    google_business_profile: location ? { account_id: location.account_id, location_id: location.location_id } : undefined,
    confirm: settings.confirm ? "line" : "none",
  };
}
