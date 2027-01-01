import { createServer, type Server } from "node:http";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { isPublicAddress, normalizeDestinationUrl, postToDestination } from "./forward-target.js";

const originalEnv = { ...process.env };
beforeEach(() => {
  process.env.VAIXIO_PUBLIC_BASE_URL = "https://vaixio.example.com";
  process.env.VAIXIO_ALLOWED_HOSTS = "vaixio.example.com,old.example.com";
  delete process.env.LINE_FORWARD_ALLOW_LOCAL;
});
afterEach(() => {
  process.env = { ...originalEnv };
});

describe("normalizeDestinationUrl", () => {
  it("accepts ordinary https URLs and drops the fragment", () => {
    expect(normalizeDestinationUrl("https://Bot.Example.net/hook?key=1#x")).toBe("https://bot.example.net/hook?key=1");
    expect(normalizeDestinationUrl("https://bot.example.net:443/")).toBe("https://bot.example.net/");
  });

  it.each([
    "http://bot.example.net/",
    "https://bot.example.net:8443/",
    "https://user:pass@bot.example.net/",
    "https://127.0.0.1/",
    "https://2130706433/",
    "https://8.8.8.8/",
    "https://[::1]/",
    "https://localhost/",
    "https://localhost./",
    "https://printer.local/",
    "https://metadata.google.internal/",
    "https://metadata.google.internal./",
    "https://vaixio.example.com/webhooks/line/shop",
    "https://VAIXIO.example.com./webhooks/line/shop",
    "https://old.example.com/",
    "http://127.0.0.1:3000/",
    "ftp://bot.example.net/",
    "not a url",
  ])("rejects %s", (url) => {
    expect(normalizeDestinationUrl(url)).toBeUndefined();
  });
});

describe("isPublicAddress", () => {
  it.each(["8.8.8.8", "172.32.0.1", "2606:4700::1111"])("allows %s", (a) => expect(isPublicAddress(a)).toBe(true));
  it.each([
    "127.0.0.1", "10.1.2.3", "172.18.0.2", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1",
    "::1", "::", "fd00::1", "fe80::1", "::ffff:127.0.0.1", "::ffff:8.8.8.8", "64:ff9b::7f00:1", "2002:7f00:1::", "2001:0:1::", "nonsense",
  ])("blocks %s", (a) => expect(isPublicAddress(a)).toBe(false));
});

describe("postToDestination", () => {
  let server: Server | undefined;
  afterEach(async () => {
    server?.closeAllConnections();
    await new Promise((resolve) => (server ? server.close(resolve) : resolve(undefined)));
    server = undefined;
  });

  async function listen(status: number, headers: Record<string, string> = {}) {
    const seen: Array<{ body: string; signature: unknown; path?: string }> = [];
    server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        seen.push({ body: Buffer.concat(chunks).toString("utf8"), signature: req.headers["x-line-signature"], path: req.url });
        res.writeHead(status, headers).end("ok");
      });
    });
    await new Promise<void>((resolve) => server!.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    return { seen, url: `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}/hook` };
  }

  it("does not connect to an address that is not allowed", async () => {
    const { seen, url } = await listen(200);
    expect(await postToDestination(url, Buffer.from("{}"), "sig")).toEqual({ ok: false, detail: "blocked_address", retryable: false });
    expect(seen).toHaveLength(0);
  });

  it("sends the bytes and signature as they are, and does not follow redirects", async () => {
    process.env.LINE_FORWARD_ALLOW_LOCAL = "1";
    const { seen, url } = await listen(302, { Location: "/elsewhere" });
    expect(await postToDestination(url, Buffer.from('{ "a": "日本語" }'), "sig")).toEqual({ ok: false, detail: "http_302", retryable: false });
    expect(seen).toEqual([{ body: '{ "a": "日本語" }', signature: "sig", path: "/hook" }]);
  });

  it("marks server errors and refused connections as retryable", async () => {
    process.env.LINE_FORWARD_ALLOW_LOCAL = "1";
    const { url } = await listen(503);
    expect(await postToDestination(url, Buffer.from("{}"), "sig")).toEqual({ ok: false, detail: "http_503", retryable: true });
    await new Promise((resolve) => server!.close(resolve));
    server = undefined;
    expect(await postToDestination(url, Buffer.from("{}"), "sig")).toEqual({ ok: false, detail: "unreachable", retryable: true });
  });
});
