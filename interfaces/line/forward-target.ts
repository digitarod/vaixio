import { lookup } from "node:dns";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";
import { parseAllowedHosts } from "../mcp/parse-allowed-hosts.js";

/**
 * LINEの通知の転送先（specs/line-webhook-forwarding.md §3・§4）。
 * URLはお客様が自由に入れるため、保存時の確認に加え、接続時にも名前解決の結果を確かめて内部のアドレスを拒否する。
 */
const TIMEOUT_MS = 10_000;

export interface ForwardResult {
  ok: boolean;
  /** http_<番号> / timeout / unreachable / blocked_address / busy */
  detail: string;
  retryable: boolean;
}

const blocked = new BlockList();
for (const [address, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24],
  ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) {
  blocked.addSubnet(address, prefix, "ipv4");
}
const globalV6 = new BlockList();
globalV6.addSubnet("2000::", 3, "ipv6");
// IPv4を埋め込む形式（Teredo・6to4）と文書用は、2000::/3の中でも通さない
const embeddedV6 = new BlockList();
embeddedV6.addSubnet("2001::", 32, "ipv6");
embeddedV6.addSubnet("2001:db8::", 32, "ipv6");
embeddedV6.addSubnet("2002::", 16, "ipv6");

export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !blocked.check(address, "ipv4");
  return family === 6 && globalV6.check(address, "ipv6") && !embeddedV6.check(address, "ipv6");
}

function isLocalTestUrl(url: URL): boolean {
  return process.env.LINE_FORWARD_ALLOW_LOCAL === "1" && url.protocol === "http:" && url.hostname === "127.0.0.1";
}

function ownHosts(): string[] {
  const base = process.env.VAIXIO_PUBLIC_BASE_URL;
  return [...(parseAllowedHosts(process.env.VAIXIO_ALLOWED_HOSTS) ?? []), ...(base && URL.canParse(base) ? [new URL(base).hostname] : [])];
}

/** 転送してよいURLなら正規化した文字列、そうでなければ undefined。 */
export function normalizeDestinationUrl(raw: string): string | undefined {
  if (!URL.canParse(raw)) return undefined;
  const url = new URL(raw);
  url.hash = "";
  if (isLocalTestUrl(url)) return url.toString();
  const host = url.hostname.replace(/\.$/, "");
  if (url.protocol !== "https:" || url.port || url.username || url.password) return undefined;
  if (isIP(host.replace(/^\[|\]$/g, "")) || !host.includes(".") || /\.(localhost|local|internal)$/.test(host)) return undefined;
  if (ownHosts().some((own) => own.toLowerCase() === host)) return undefined;
  return url.toString();
}

const publicLookup: LookupFunction = (hostname, options, callback) => {
  lookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err, "", 0);
    if (addresses.length === 0 || addresses.some((a) => !isPublicAddress(a.address))) {
      return callback(Object.assign(new Error("blocked address"), { code: "BLOCKED_ADDRESS" }), "", 0);
    }
    if (options.all) return callback(null, addresses);
    callback(null, addresses[0].address, addresses[0].family);
  });
};

/** 1回だけ送る。例外は投げない。リダイレクトは追わず、応答の本文は読まない。 */
export function postToDestination(rawUrl: string, body: Buffer, signature: string): Promise<ForwardResult> {
  // 保存した後に制限や自分のドメインが変わっていることがあるので、送る直前にも確かめる
  const normalized = normalizeDestinationUrl(rawUrl);
  if (!normalized) return Promise.resolve({ ok: false, detail: "blocked_address", retryable: false });
  const url = new URL(normalized);
  const local = isLocalTestUrl(url);
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  return new Promise((resolve) => {
    const req = (local ? httpRequest : httpsRequest)(
      url,
      {
        method: "POST",
        agent: false,
        signal,
        ...(local ? {} : { lookup: publicLookup }),
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Content-Length": body.length,
          "X-Line-Signature": signature,
          "User-Agent": "VAIXIO-LINE-Forwarder/1.0",
        },
      },
      (res) => {
        const status = res.statusCode ?? 0;
        res.on("error", () => undefined);
        res.destroy();
        resolve({ ok: status >= 200 && status < 300, detail: `http_${status}`, retryable: status === 429 || status >= 500 });
      },
    );
    req.on("error", (err: NodeJS.ErrnoException) => {
      if (err.code === "BLOCKED_ADDRESS") resolve({ ok: false, detail: "blocked_address", retryable: false });
      else resolve({ ok: false, detail: signal.aborted ? "timeout" : "unreachable", retryable: true });
    });
    req.end(body);
  });
}
