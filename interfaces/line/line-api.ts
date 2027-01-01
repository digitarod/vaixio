import { z } from "zod";

/**
 * LINE設定（specs/dashboard-line-settings.md §3）で使うLINE Messaging APIの呼び出し。
 * ツールではなく設定作業なので Router は通さない。まだ保存していないトークンで呼ぶため、トークンは引数で受け取る。
 * エラーにトークンを含めない。
 */
const TIMEOUT_MS = 10_000;

const BotInfo = z.object({ displayName: z.string(), basicId: z.string().optional() });
const TokenInfo = z.object({ client_id: z.string() });
const WebhookEndpoint = z.object({ endpoint: z.string(), active: z.boolean() });
const WebhookTest = z.object({ success: z.boolean(), statusCode: z.number().optional(), reason: z.string().optional() });
const Profile = z.object({ displayName: z.string() });

export type WebhookEndpoint = z.infer<typeof WebhookEndpoint>;

export class LineApiError extends Error {
  constructor(readonly status: number | undefined, message: string) {
    super(message);
    this.name = "LineApiError";
  }
}

const baseUrl = (): string => process.env.LINE_API_BASE_URL || "https://api.line.me";

async function call(token: string, path: string, init: { method?: string; body?: unknown } = {}): Promise<unknown> {
  const base = baseUrl();
  let res: Response;
  try {
    res = await fetch(`${base}/v2/bot${path}`, {
      method: init.method ?? "GET",
      headers: { Authorization: `Bearer ${token}`, ...(init.body ? { "Content-Type": "application/json" } : {}) },
      body: init.body ? JSON.stringify(init.body) : undefined,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new LineApiError(undefined, `line api unreachable: ${path}`);
  }
  if (!res.ok) throw new LineApiError(res.status, `line api error (${res.status}): ${path}`);
  return res.json().catch(() => ({}));
}

/** §8.4: 外部APIの応答は境界で検証する。 */
function parse<T>(schema: z.ZodType<T>, body: unknown, path: string): T {
  const result = schema.safeParse(body);
  if (!result.success) throw new LineApiError(undefined, `unexpected line api response: ${path}`);
  return result.data;
}

export async function getBotName(token: string): Promise<string> {
  return parse(BotInfo, await call(token, "/info"), "/info").displayName;
}

/** LINE公式アカウントのベーシックID（@から始まる）。表示用なので、取得できなければ undefined。 */
export async function getBasicId(token: string): Promise<string | undefined> {
  try {
    return parse(BotInfo, await call(token, "/info"), "/info").basicId;
  } catch {
    return undefined;
  }
}

/** トークンを発行したチャネルのID。表示用なので、取得できなければ undefined。 */
export async function getChannelId(token: string): Promise<string | undefined> {
  try {
    const res = await fetch(`${baseUrl()}/v2/oauth/verify`, {
      method: "POST",
      body: new URLSearchParams({ access_token: token }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return res.ok ? parse(TokenInfo, await res.json(), "/oauth/verify").client_id : undefined;
  } catch {
    return undefined;
  }
}

/** 設定済みのWebhook URL。未設定なら undefined。 */
export async function getWebhookEndpoint(token: string): Promise<WebhookEndpoint | undefined> {
  const path = "/channel/webhook/endpoint";
  try {
    const found = parse(WebhookEndpoint, await call(token, path), path);
    return found.endpoint === "" ? undefined : found;
  } catch (err) {
    if (err instanceof LineApiError && err.status === 404) return undefined;
    throw err;
  }
}

export async function setWebhookEndpoint(token: string, endpoint: string): Promise<void> {
  await call(token, "/channel/webhook/endpoint", { method: "PUT", body: { endpoint } });
}

/** LINEから指定URLへ署名付きの空イベントを送ってもらう。 */
export async function testWebhook(token: string, endpoint: string): Promise<z.infer<typeof WebhookTest>> {
  const path = "/channel/webhook/test";
  return parse(WebhookTest, await call(token, path, { method: "POST", body: { endpoint } }), path);
}

/** 友だちの表示名。取得できない（ブロック中など）場合は undefined。 */
export async function getDisplayName(token: string, userId: string): Promise<string | undefined> {
  try {
    return parse(Profile, await call(token, `/profile/${encodeURIComponent(userId)}`), "/profile").displayName;
  } catch {
    return undefined;
  }
}
