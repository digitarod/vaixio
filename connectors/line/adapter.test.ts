import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import adapter from "./adapter.js";

const ctx = { traceId: "tr_test", customer: "test-customer", dryRun: false };

function jsonResponse(status: number, body: unknown) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

describe("line adapter (fixture)", () => {
  beforeEach(() => {
    process.env.VAULT__TEST_CUSTOMER__LINE = "dummy-channel-token";
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.VAULT__TEST_CUSTOMER__LINE;
  });

  it("reports healthy on healthCheck", async () => {
    const result = await adapter.healthCheck();
    expect(result).toEqual({ platform: "line", healthy: true });
  });

  it("returns NOT_ALLOWED for an unknown tool", async () => {
    const result = await adapter.invoke("line.does.not.exist", {}, ctx);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("NOT_ALLOWED");
  });

  describe("line.message.send", () => {
    it("dry_run: does not call the LINE API and returns a preview", async () => {
      const fetchSpy = vi.fn();
      vi.stubGlobal("fetch", fetchSpy);

      const result = await adapter.invoke("line.message.send", { to: "U123", message: "hello" }, { ...ctx, dryRun: true });
      expect(result).toEqual({ ok: true, data: { dry_run: true, would_send: { to: "U123", message: "hello" } } });
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it("pushes a text message and reports delivery", async () => {
      const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, {}));
      vi.stubGlobal("fetch", fetchMock);

      const result = await adapter.invoke("line.message.send", { to: "U123", message: "hello" }, ctx);
      expect(result).toEqual({ ok: true, data: { delivered: true } });

      const [url, options] = fetchMock.mock.calls[0];
      expect(url).toBe("https://api.line.me/v2/bot/message/push");
      expect(options.headers.Authorization).toBe("Bearer dummy-channel-token");
      expect(JSON.parse(options.body)).toEqual({
        to: "U123",
        messages: [{ type: "text", text: "hello" }],
      });
    });

    it("throws (for router taxonomy classification) when LINE returns an error", async () => {
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse(429, { message: "rate limited" })));

      await expect(adapter.invoke("line.message.send", { to: "U123", message: "hi" }, ctx)).rejects.toMatchObject({
        status: 429,
      });
    });
  });

  describe("line.profile.get", () => {
    it("returns the normalized profile", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue(jsonResponse(200, { displayName: "Taro", userId: "U123", pictureUrl: "https://x/y.jpg" })),
      );

      const result = await adapter.invoke("line.profile.get", { userId: "U123" }, ctx);
      expect(result).toEqual({
        ok: true,
        data: { displayName: "Taro", userId: "U123", pictureUrl: "https://x/y.jpg" },
      });
    });

    it("returns INVALID_INPUT (not a thrown error) when LINE returns 404", async () => {
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse(404, { message: "not found" })));

      const result = await adapter.invoke("line.profile.get", { userId: "Ughost" }, ctx);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBe("INVALID_INPUT");
        expect(result.error.hint).toContain("ブロック解除");
      }
    });

    it("throws for other error statuses", async () => {
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(jsonResponse(401, { message: "invalid token" })));

      await expect(adapter.invoke("line.profile.get", { userId: "U123" }, ctx)).rejects.toMatchObject({ status: 401 });
    });
  });
});

describe("line adapter: content/reply (fixture)", () => {
  let dir: string;
  beforeEach(async () => {
    process.env.VAULT__TEST_CUSTOMER__LINE = "dummy-channel-token";
    dir = await mkdtemp(join(tmpdir(), "vaixio-line-media-"));
    process.env.VAIXIO_MEDIA_DIR = dir;
    process.env.VAIXIO_PUBLIC_BASE_URL = "https://vaixio.example.com";
  });
  afterEach(async () => {
    vi.unstubAllGlobals();
    delete process.env.VAULT__TEST_CUSTOMER__LINE;
    delete process.env.VAIXIO_MEDIA_DIR;
    delete process.env.VAIXIO_PUBLIC_BASE_URL;
    await rm(dir, { recursive: true, force: true });
  });

  function binaryResponse(status: number, bytes: Uint8Array, contentType = "image/jpeg") {
    return {
      ok: status >= 200 && status < 300,
      status,
      headers: new Headers({ "content-type": contentType, "content-length": String(bytes.byteLength) }),
      arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
      text: async () => "",
    };
  }

  const png = (() => {
    const bytes = new Uint8Array(33);
    bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
    new DataView(bytes.buffer).setUint32(16, 1080);
    new DataView(bytes.buffer).setUint32(20, 1350);
    return bytes;
  })();

  it("line.content.save downloads the image and returns a public media URL", async () => {
    const fetchMock = vi.fn().mockResolvedValue(binaryResponse(200, png, "image/png"));
    vi.stubGlobal("fetch", fetchMock);

    const result = await adapter.invoke("line.content.save", { message_id: "4711" }, ctx);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const data = result.data as { media_id: string; url: string; width: number; height: number; content_type: string };
    expect(data.url).toBe(`https://vaixio.example.com/media/${data.media_id}`);
    expect(data).toMatchObject({ content_type: "image/png", width: 1080, height: 1350 });
    expect(fetchMock.mock.calls[0][0]).toBe("https://api-data.line.me/v2/bot/message/4711/content");
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe("Bearer dummy-channel-token");
  });

  it("line.content.save rejects non-image content", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(binaryResponse(200, new TextEncoder().encode("not an image"), "video/mp4")));
    const result = await adapter.invoke("line.content.save", { message_id: "1" }, ctx);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("INVALID_INPUT");
  });

  it("line.content.save rejects content over 10MB", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ...binaryResponse(200, png), headers: new Headers({ "content-length": String(11 * 1024 * 1024) }) }));
    const result = await adapter.invoke("line.content.save", { message_id: "1" }, ctx);
    expect(result.ok).toBe(false);
  });

  it("line.message.reply sends quick reply buttons as postback actions", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, {}));
    vi.stubGlobal("fetch", fetchMock);
    const result = await adapter.invoke(
      "line.message.reply",
      { reply_token: "rt", message: "ok?", quick_reply: [{ label: "投稿する", postback_data: "vaixio:post:x" }, { label: "はい" }] },
      ctx,
    );
    expect(result).toEqual({ ok: true, data: { delivered: true } });
    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.line.me/v2/bot/message/reply");
    expect(JSON.parse(options.body)).toEqual({
      replyToken: "rt",
      messages: [
        {
          type: "text",
          text: "ok?",
          quickReply: {
            items: [
              { type: "action", action: { type: "postback", label: "投稿する", data: "vaixio:post:x", displayText: "投稿する" } },
              { type: "action", action: { type: "message", label: "はい", text: "はい" } },
            ],
          },
        },
      ],
    });
  });

  it("line.message.reply dry_run does not call LINE", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const result = await adapter.invoke("line.message.reply", { reply_token: "rt", message: "x" }, { ...ctx, dryRun: true });
    expect(result.ok).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
