import type { ToolError, ToolInvocationResult } from "../../core/domain/schemas.js";
import type { Connector, HealthStatus } from "../../core/ports/connector.js";
import { parseCsv } from "./csv.js";

/**
 * 共有リンクのGoogleスプレッドシートを読む（specs/line-ai-answer.md §2・§12）。
 * 受け取ったURLへは接続せず、シートのIDと番号だけを取り出してURLを組み立てる。
 */
const TIMEOUT_MS = 10_000;
const MAX_BYTES = 1024 * 1024;
const MAX_REDIRECTS = 3;

const SHARE_HINT =
  "スプレッドシートを開けませんでした。右上の「共有」で、「リンクを知っている全員」を「閲覧者」にしてから、もう一度お試しください";

const adapter: Connector = {
  async invoke(toolName: string, args: unknown): Promise<ToolInvocationResult> {
    if (toolName !== "google_sheets.sheet.read") {
      return {
        ok: false,
        error: { code: "NOT_ALLOWED", message: `unknown tool: ${toolName}`, retriable: false, hint: "manifest.json の tools 一覧を確認してください" },
      };
    }
    return readSheet((args as { url: string }).url);
  },

  async healthCheck(): Promise<HealthStatus> {
    // 鍵の要らない公開リンクだけを読むため、アダプタを読み込めていることだけを示す
    return { platform: "google_sheets", healthy: true };
  },
};

/** 編集画面や共有のリンクから、シートのIDと番号を取り出す。 */
export function parseSheetUrl(value: string): { id: string; gid: string } | undefined {
  if (!URL.canParse(value.trim())) return undefined;
  const url = new URL(value.trim());
  const id = /^\/spreadsheets\/(?:u\/\d+\/)?d\/([A-Za-z0-9_-]{20,100})(?:\/|$)/.exec(url.pathname)?.[1];
  if (url.protocol !== "https:" || url.host !== "docs.google.com" || !id) return undefined;
  const gid = /(?:^|[#&])gid=(\d{1,12})/.exec(url.hash)?.[1] ?? /^\d{1,12}$/.exec(url.searchParams.get("gid") ?? "")?.[0];
  return { id, gid: gid ?? "" };
}

async function readSheet(value: string): Promise<ToolInvocationResult> {
  const sheet = parseSheetUrl(value);
  if (!sheet) {
    return { ok: false, error: inputError("not a spreadsheet url", "Googleスプレッドシートを開いた時の、https://docs.google.com/spreadsheets/d/ で始まるリンクを貼り付けてください") };
  }
  const res = await open(`https://docs.google.com/spreadsheets/d/${sheet.id}/export?format=csv${sheet.gid ? `&gid=${sheet.gid}` : ""}`);
  const body = await readText(res);
  return { ok: true, data: { name: sheetName(res.headers.get("content-disposition")), rows: parseCsv(body) } };
}

/** 転送先は、Googleのファイルの配信元だけを許す。ログイン画面へ送られた時は、共有されていない。 */
async function open(first: string): Promise<Response> {
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  let url = first;
  for (let i = 0; i <= MAX_REDIRECTS; i++) {
    const res = await fetch(url, { redirect: "manual", signal });
    const location = res.headers.get("location");
    if (res.status >= 300 && res.status < 400 && location) {
      const next = new URL(location, url);
      if (next.protocol !== "https:" || !(next.host === "docs.google.com" || next.host.endsWith(".googleusercontent.com"))) {
        throw inputError("redirected outside of google docs", SHARE_HINT);
      }
      url = next.toString();
      continue;
    }
    if (res.status === 429 || res.status >= 500) throw Object.assign(new Error(`google sheets error: ${res.status}`), { status: res.status });
    if (res.status === 400) throw inputError("sheet not found", "リンクのシートが見つかりません。使うシートを開いた状態で、リンクをコピーし直してください");
    if (!res.ok || !res.headers.get("content-type")?.startsWith("text/csv")) throw inputError(`sheet is not readable: ${res.status}`, SHARE_HINT);
    return res;
  }
  throw Object.assign(new Error("too many redirects"), { status: 502 });
}

async function readText(res: Response): Promise<string> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of res.body ?? []) {
    size += chunk.byteLength;
    if (size > MAX_BYTES) throw inputError("sheet is too large", "シートが大きすぎます。質問への答えに使う内容だけのシートを用意してください");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

/** 「ファイル名 - シート名.csv」から、画面に出す名前を作る。 */
function sheetName(disposition: string | null): string {
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(disposition ?? "")?.[1];
  try {
    return (encoded ? decodeURIComponent(encoded).replace(/\.csv$/i, "") : "").slice(0, 200) || "スプレッドシート";
  } catch {
    return "スプレッドシート";
  }
}

const inputError = (message: string, hint: string): ToolError => ({ code: "INVALID_INPUT", message, retriable: false, hint });

export default adapter;
