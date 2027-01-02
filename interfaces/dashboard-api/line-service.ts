import type { CustomerRecord } from "../../core/db/repositories/customers.js";
import * as repo from "../../core/db/repositories/line-settings.js";
import type { LineCrosspostTarget, LineInboundConfig } from "../../core/domain/schemas.js";
import { loadCustomerConfig } from "../../core/registry/customer-config.js";
import { loadLineConnection, resolveLineAccessToken, sealLineSecret } from "../../core/registry/line-connection.js";
import { getStatelessLineToken } from "../../core/registry/line-token.js";
import { log } from "../../core/telemetry/logger.js";
import * as line from "../line/line-api.js";
import { parseAllowedHosts } from "../mcp/parse-allowed-hosts.js";
import { checkKeepable, keepDestination, listDestinations } from "./line-destinations.js";
import { LineSettingsError } from "./line-errors.js";
import { aiConfigured, reviewsAvailable } from "../reviews/review-service.js";
import { generateSenderCode, hashSenderCode, SENDER_CODE_TTL_MS } from "../line/sender-code.js";

/** ダッシュボードのLINE設定の処理本体（specs/dashboard-line-settings.md）。キーの値はここからは返さず、ログにも出さない（確認は line-keys.ts）。 */
const REQUIRED_TOOLS = ["line.content.save", "line.message.reply", "line.message.send"];
export const TARGET_TOOLS: Record<LineCrosspostTarget, string[]> = {
  instagram: ["instagram.post.create"],
  google_business_profile: ["google_business_profile.post.create", "google_business_profile.photo.add"],
};

export interface Availability {
  available: boolean;
  availableTargets: LineCrosspostTarget[];
  reviews: boolean;
}

export function availabilityOf(allowedTools: string[]): Availability {
  const has = (names: string[]) => names.every((name) => allowedTools.includes(name));
  const available = has(REQUIRED_TOOLS);
  const targets = Object.keys(TARGET_TOOLS) as LineCrosspostTarget[];
  return { available, availableTargets: available ? targets.filter((t) => has(TARGET_TOOLS[t])) : [], reviews: available && reviewsAvailable(allowedTools) };
}

/** LINEに登録するWebhook URL。ほかのサービスのリダイレクトURIと別のドメインにしたい時は LINE_WEBHOOK_BASE_URL で変える。 */
export function webhookUrlOf(slug: string): string {
  const base = process.env.LINE_WEBHOOK_BASE_URL || process.env.VAIXIO_PUBLIC_BASE_URL;
  if (!base) throw new LineSettingsError("LINE_UNAVAILABLE", "VAIXIO_PUBLIC_BASE_URL が未設定です");
  return new URL(`/webhooks/line/${encodeURIComponent(slug)}`, base).toString();
}

/** 既に自分のWebhookを指しているか。公開ドメインが複数ある場合、どのドメインでも自分のものとみなす。 */
function isOwnWebhook(endpoint: string, url: string): boolean {
  if (!URL.canParse(endpoint)) return false;
  const [current, own] = [new URL(endpoint), new URL(url)];
  if (current.pathname !== own.pathname) return false;
  return current.host === own.host || (parseAllowedHosts(process.env.VAIXIO_ALLOWED_HOSTS) ?? []).includes(current.hostname);
}

export async function getLineOverview(customer: CustomerRecord, availability: Availability): Promise<Record<string, unknown>> {
  const url = webhookUrlOf(customer.slug);
  const settings = await repo.findLineSettings(customer.slug);
  const connection = await loadLineConnection(customer.slug);
  const status = connection ? await webhookStatus(customer.slug, url) : "unknown";
  const senders = settings ? await repo.listLineSenders(customer.id) : [];
  const inbound = settings ? undefined : connection?.inbound;
  const configLocation = inbound?.google_business_profile;
  return {
    available: availability.available,
    availableTargets: availability.availableTargets,
    connected: connection !== undefined,
    managedBy: settings ? "dashboard" : (connection?.managedBy ?? "none"),
    // 自動: VAIXIOがトークンを発行する。手動: 以前に登録した長期トークンを使っている（specs/line-easy-connect.md §4）
    tokenMode: connection ? (connection.channelId ? "auto" : "manual") : null,
    botName: settings?.botName ?? null,
    webhook: { url, status },
    targets: settings?.targets ?? inbound?.targets ?? [],
    googleLocation: settings?.googleLocation ?? (configLocation ? { ...configLocation, name: "" } : null),
    confirm: settings?.confirm ?? inbound?.confirm !== "none",
    // userIdは画面に出さない（§4）
    senders: senders.map((s) => ({ id: s.id, name: s.displayName, createdAt: s.createdAt })),
    destinations: await listDestinations(customer.id),
    reviews: {
      available: availability.reviews,
      enabled: Boolean(settings?.reviewNotifySince),
      ai: aiConfigured(),
      checkedAt: settings?.reviewCheckedAt ?? null,
      error: settings?.reviewError ?? null,
    },
  };
}

async function webhookStatus(slug: string, url: string): Promise<"active" | "inactive" | "other_url" | "unknown"> {
  try {
    const current = await line.getWebhookEndpoint(await resolveLineAccessToken(slug));
    if (!current || !isOwnWebhook(current.endpoint, url)) return "other_url";
    return current.active ? "active" : "inactive";
  } catch {
    return "unknown";
  }
}

export interface ConnectInput {
  channelId: string;
  channelSecret: string;
  /** 今と違うLINE公式アカウントへの切り替えを、お店が確認済み */
  switchAccount: boolean;
  replaceWebhook: boolean;
  /** 元のWebhook URLを転送先に加える（specs/line-webhook-forwarding.md §5） */
  keepExisting: boolean;
}

/** 今つながっているアカウントと違えば、両方の名前とIDを入れて知らせる。今のアカウントが分からない時は止めない。 */
async function confirmSameAccount(slug: string, channelId: string, next: { displayName: string; basicId?: string }): Promise<void> {
  const connection = await loadLineConnection(slug);
  if (!connection || connection.channelId === channelId) return;
  const token = await resolveLineAccessToken(slug).catch(() => undefined);
  const currentId = connection.channelId ?? (token && (await line.getChannelId(token)));
  if (!currentId || currentId === channelId) return;
  const current = token ? await line.getBotInfo(token).catch(() => undefined) : undefined;
  const label = (bot?: { displayName: string; basicId?: string }) => (bot ? `「${bot.displayName}」${bot.basicId ? `（${bot.basicId}）` : ""}` : "別のアカウント");
  throw new LineSettingsError("LINE_ACCOUNT_DIFFERENT", `今つながっているのは${label(current)}、貼り付けた値は${label(next)}のものです。`);
}

/** §3: トークンの発行（IDとシークレットの確認）→ 既存Webhookの確認 → 保存 → LINEからの接続テスト → Webhook URLの設定。 */
export async function connectLine(customer: CustomerRecord, input: ConnectInput): Promise<void> {
  const ownUrl = webhookUrlOf(customer.slug);

  let token: string;
  let botName: string;
  let current: line.WebhookEndpoint | undefined;
  try {
    token = await getStatelessLineToken(input.channelId, input.channelSecret);
    const bot = await line.getBotInfo(token);
    botName = bot.displayName;
    if (!input.switchAccount) await confirmSameAccount(customer.slug, input.channelId, bot);
    current = await line.getWebhookEndpoint(token);
  } catch (err) {
    throw toSettingsError(err);
  }
  const alreadyOwn = current !== undefined && isOwnWebhook(current.endpoint, ownUrl);
  if (current && !alreadyOwn && !input.replaceWebhook) {
    throw new LineSettingsError("LINE_WEBHOOK_IN_USE", current.endpoint);
  }
  const url = current && alreadyOwn ? current.endpoint : ownUrl;
  const keepUrl = current && !alreadyOwn && input.keepExisting ? await checkKeepable(customer.id, current.endpoint) : undefined;

  const previous = await repo.findLineSettings(customer.slug);
  const legacy = previous ? undefined : (await loadCustomerConfig(customer.slug))?.line_inbound;
  await repo.saveLineKeys(
    customer.id,
    {
      channelSecretEnc: sealLineSecret(customer.id, "channel_secret", input.channelSecret),
      channelId: input.channelId,
      accessTokenEnc: null,
      botName,
    },
    legacy ? legacyOptions(legacy) : undefined,
  );

  let undoKeep: (() => Promise<void>) | undefined;
  try {
    const result = await line.testWebhook(token, url);
    if (!result.success) throw new LineSettingsError("LINE_WEBHOOK_UNREACHABLE", result.reason);
    if (keepUrl) undoKeep = await keepDestination(customer.id, keepUrl);
    if (!alreadyOwn) await line.setWebhookEndpoint(token, url);
    for (const userId of legacy?.allowed_senders ?? []) {
      await repo.upsertLineSender(customer.id, userId, (await line.getDisplayName(token, userId)) ?? null);
    }
  } catch (err) {
    await undoKeep?.();
    if (previous) await repo.saveLineKeys(customer.id, pickKeys(previous));
    else await repo.deleteLineSettings(customer.id);
    throw toSettingsError(err);
  }
  await logChange(customer.slug, "line_settings_connected");
}

function pickKeys(settings: repo.LineSettings): repo.LineKeys {
  const { channelSecretEnc, channelId, accessTokenEnc, botName } = settings;
  return { channelSecretEnc, channelId, accessTokenEnc, botName };
}

function legacyOptions(legacy: LineInboundConfig): repo.LinePostingOptions {
  const location = legacy.google_business_profile;
  return {
    targets: legacy.targets,
    googleLocation: location ? { ...location, name: "" } : null,
    confirm: legacy.confirm === "line",
  };
}

/** LINEの呼び出しの失敗（statusを持つ例外）を画面向けのエラーに直す。DBなどの失敗はそのまま返す。 */
function toSettingsError(err: unknown): unknown {
  if (err instanceof LineSettingsError || !(err instanceof Error) || !("status" in err)) return err;
  if (err.status === 401 || err.status === 403) return new LineSettingsError("LINE_KEYS_INVALID");
  return new LineSettingsError("LINE_UNAVAILABLE", err.message);
}

export async function requireConnected(customer: CustomerRecord): Promise<void> {
  const settings = await repo.findLineSettings(customer.slug);
  if (!settings?.channelSecretEnc) throw new LineSettingsError("LINE_NOT_CONNECTED");
}

export async function disconnectLine(customer: CustomerRecord): Promise<void> {
  await requireConnected(customer);
  await repo.disconnectLine(customer.id);
  await logChange(customer.slug, "line_settings_disconnected");
}

export async function savePostingOptions(
  customer: CustomerRecord,
  options: repo.LinePostingOptions,
  availability: Availability,
): Promise<void> {
  await requireConnected(customer);
  if (options.targets.some((t) => !availability.availableTargets.includes(t))) throw new LineSettingsError("NOT_ALLOWED");
  if (options.targets.includes("google_business_profile") && !options.googleLocation) {
    throw new LineSettingsError("INVALID_INPUT", "Googleビジネスプロフィールの店舗を選んでください");
  }
  await repo.updateLinePostingOptions(customer.id, options);
  await logChange(customer.slug, "line_settings_saved");
}

export async function issueSenderCode(customer: CustomerRecord, now = new Date()): Promise<{ code: string; expiresAt: string }> {
  await requireConnected(customer);
  const code = generateSenderCode();
  const expiresAt = new Date(now.getTime() + SENDER_CODE_TTL_MS);
  await repo.setLineSenderCode(customer.id, hashSenderCode(code), expiresAt);
  return { code, expiresAt: expiresAt.toISOString() };
}

export async function removeSender(customer: CustomerRecord, id: string): Promise<void> {
  if (await repo.deleteLineSender(customer.id, id)) await logChange(customer.slug, "line_sender_removed");
}

export async function logChange(customer: string, phase: string): Promise<void> {
  await log({ trace_id: "line_settings", customer, phase });
}
