import { createHmac } from "node:crypto";
import express from "express";
import type { Server } from "node:http";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { CustomerConfig } from "../../core/domain/schemas.js";
import type { Router } from "../../core/router/index.js";
import type { InboundEvent } from "./line-events.js";

const configs: Record<string, CustomerConfig> = {
  shop: {
    customer: "shop",
    mcp_path: "/mcp/shop",
    allowed_tools: [],
    credentials: { line_channel_secret: "vault://shop/line_channel_secret" },
    confirm_policy: { destructive: "dry_run_first" },
    audit: false,
    line_inbound: { allowed_senders: ["Ustaff"], targets: ["instagram"], confirm: "line" },
  },
  nolin: {
    customer: "nolin",
    mcp_path: "/mcp/nolin",
    allowed_tools: [],
    credentials: {},
    confirm_policy: { destructive: "dry_run_first" },
    audit: false,
  },
};

vi.mock("../../core/registry/customer-config.js", () => ({
  loadCustomerConfig: vi.fn(async (slug: string) => configs[slug]),
}));
vi.mock("../../core/telemetry/logger.js", () => ({ log: vi.fn(async () => undefined) }));

const { mountLineWebhook, KeyedQueue } = await import("./line-webhook.js");
const { log } = await import("../../core/telemetry/logger.js");

const SECRET = "test-channel-secret";
const handled: InboundEvent[] = [];

describe("LINE webhook endpoint", () => {
  let server: Server;
  let baseUrl: string;

  beforeAll(async () => {
    const root = express();
    mountLineWebhook(root, {} as Router, {
      handle: async (_c, _id, _cfg, event) => {
        handled.push(event);
      },
      resolveCustomerId: async () => "c1",
    });
    // MCP用アプリと同じく express.json() が後段にあっても生ボディで検証できること
    const inner = express();
    inner.use(express.json());
    root.use(inner);
    await new Promise<void>((resolve) => {
      server = root.listen(0, () => resolve());
    });
    const address = server.address();
    if (address && typeof address === "object") baseUrl = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  beforeEach(() => {
    handled.length = 0;
    process.env.VAULT__SHOP__LINE_CHANNEL_SECRET = SECRET;
  });

  const sign = (body: string, secret = SECRET) => createHmac("sha256", secret).update(body).digest("base64");
  const post = (customer: string, body: string, signature?: string) =>
    fetch(`${baseUrl}/webhooks/line/${customer}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(signature ? { "X-Line-Signature": signature } : {}) },
      body,
    });

  // 署名は送られてきたバイト列そのものに対して計算される（JSONの再シリアライズでは一致しない書式）
  const body = `{"destination":"Ubot","events":[
    {"type":"message","replyToken":"rt","source":{"type":"user","userId":"Ustaff"},"message":{"id":"1","type":"image","imageSet":{"id":"s","index":1,"total":2}}},
    {"type":"message","replyToken":"rt2","source":{"type":"user","userId":"Ustranger"},"message":{"id":"2","type":"image"}},
    {"type":"message","replyToken":"rt3","source":{"type":"group","groupId":"G","userId":"Ustaff"},"message":{"id":"3","type":"image"}},
    {"type":"follow","replyToken":"rt4","source":{"type":"user","userId":"Ustaff"}},
    {"type":"message","replyToken":"rt5","source":{"type":"user","userId":"Ustaff"},"message":{"id":"5","type":"text","text":"\\u65b0\\u30e1\\u30cb\\u30e5\\u30fc"}}
  ]}`;

  it("accepts a correctly signed request and only passes allowed 1:1 image/text events on", async () => {
    const res = await post("shop", body, sign(body));
    expect(res.status).toBe(200);
    await vi.waitFor(() => expect(handled).toHaveLength(2));
    expect(handled[0]).toMatchObject({ kind: "image", userId: "Ustaff", messageId: "1", imageSet: { id: "s", index: 1, total: 2 } });
    expect(handled[1]).toMatchObject({ kind: "text", text: "新メニュー" });
  });

  it("does not log who sent a photo when the sender is not staff", async () => {
    vi.mocked(log).mockClear();
    await post("shop", body, sign(body));
    await vi.waitFor(() => expect(log).toHaveBeenCalledWith(expect.objectContaining({ phase: "line_webhook_sender_not_allowed" })));
    expect(JSON.stringify(vi.mocked(log).mock.calls)).not.toContain("Ustranger");
  });

  it("rejects a missing or wrong signature without processing", async () => {
    expect((await post("shop", body)).status).toBe(401);
    expect((await post("shop", body, sign(body, "other-secret"))).status).toBe(401);
    expect((await post("shop", body.replace("Ustaff", "Uevil"), sign(body))).status).toBe(401);
    expect(handled).toHaveLength(0);
  });

  it("returns 200 for the LINE Developers verify request (no events)", async () => {
    const empty = '{"destination":"Ubot","events":[]}';
    expect((await post("shop", empty, sign(empty))).status).toBe(200);
  });

  it("returns 404 for customers without line_inbound and unknown customers", async () => {
    expect((await post("nolin", body, sign(body))).status).toBe(404);
    expect((await post("ghost", body, sign(body))).status).toBe(404);
  });

  it("returns 503 when the channel secret is not configured", async () => {
    delete process.env.VAULT__SHOP__LINE_CHANNEL_SECRET;
    expect((await post("shop", body, sign(body))).status).toBe(503);
  });
});

describe("KeyedQueue", () => {
  it("runs tasks for the same key one at a time, in order", async () => {
    const queue = new KeyedQueue();
    const order: string[] = [];
    const slow = queue.run("k", async () => {
      await new Promise((r) => setTimeout(r, 20));
      order.push("a");
    });
    const fast = queue.run("k", async () => {
      order.push("b");
    });
    await Promise.all([slow, fast]);
    expect(order).toEqual(["a", "b"]);
  });
});
