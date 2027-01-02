import { createHash } from "node:crypto";
import { z } from "zod";

/**
 * チャネルIDとシークレットから、短命のアクセストークン（ステートレス。15分）を発行する（specs/line-easy-connect.md §3）。
 * トークンはメモリだけに置き、DBにもログにも残さない。エラーにもIDとシークレットを含めない。
 */
const TIMEOUT_MS = 10_000;
const RENEW_BEFORE_MS = 2 * 60 * 1000;
const TokenResponse = z.object({ access_token: z.string().min(1), expires_in: z.number().positive() });

interface Entry {
  token: Promise<string>;
  /** 発行中は Infinity（同時の呼び出しを1回の発行にまとめる） */
  renewAt: number;
}

const cache = new Map<string, Entry>();

/** シークレットが違えば別のものとして扱う。シークレットそのものはキーに残さない。 */
const keyOf = (channelId: string, channelSecret: string): string =>
  createHash("sha256").update(JSON.stringify([channelId, channelSecret])).digest("hex");

export function getStatelessLineToken(channelId: string, channelSecret: string): Promise<string> {
  const now = Date.now();
  const key = keyOf(channelId, channelSecret);
  const current = cache.get(key);
  if (current && current.renewAt > now) return current.token;

  for (const [k, entry] of cache) if (entry.renewAt <= now) cache.delete(k);
  const issued = issue(channelId, channelSecret);
  const entry: Entry = { token: issued.then((r) => r.access_token), renewAt: Number.POSITIVE_INFINITY };
  cache.set(key, entry);
  issued.then(
    (r) => void (entry.renewAt = now + r.expires_in * 1000 - RENEW_BEFORE_MS),
    () => void (cache.get(key) === entry && cache.delete(key)),
  );
  return entry.token;
}

async function issue(channelId: string, channelSecret: string): Promise<z.infer<typeof TokenResponse>> {
  let res: Response;
  try {
    res = await fetch(`${process.env.LINE_API_BASE_URL || "https://api.line.me"}/oauth2/v3/token`, {
      method: "POST",
      body: new URLSearchParams({ grant_type: "client_credentials", client_id: channelId, client_secret: channelSecret }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw failure(503, "LINEに接続できず、アクセストークンを発行できませんでした");
  }
  // IDかシークレットが違う時、LINEは400か401を返す。どちらも資格情報の問題として扱う。
  if (res.status === 400 || res.status === 401 || res.status === 403) {
    throw failure(401, "LINEのアクセストークンを発行できません。LINE側でチャネルシークレットが変わっていないか確認し、「LINE設定」で登録し直してください");
  }
  if (!res.ok) throw failure(res.status, `LINEがアクセストークンの発行に失敗しました (${res.status})`);
  const parsed = TokenResponse.safeParse(await res.json().catch(() => undefined));
  if (!parsed.success) throw failure(503, "LINEからのアクセストークンの応答を読み取れませんでした");
  return parsed.data;
}

function failure(status: number, message: string): Error {
  return Object.assign(new Error(message), { status });
}
