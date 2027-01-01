import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LineDestination } from "../../core/db/repositories/line-destinations.js";
import { verifyLineSignature } from "./line-events.js";

vi.mock("../../core/telemetry/logger.js", () => ({ log: vi.fn(async () => undefined) }));
const { createLineForwarder, selectForDestination, signLineBody } = await import("./line-forward.js");
const { log } = await import("../../core/telemetry/logger.js");

const SECRET = "channel-secret";
const text = (userId: string, value: string) => ({ type: "message", source: { type: "user", userId }, message: { id: "1", type: "text", text: value } });
const follow = { type: "follow", source: { type: "user", userId: "Uguest" } };
const beacon = { type: "beacon", source: { type: "user", userId: "Uguest" }, beacon: { hwid: "x" } };

function delivery(events: unknown[]) {
  const rawBody = Buffer.from(`{ "destination": "Ubot",  "events": ${JSON.stringify(events)} }`);
  return { customer: "shop", customerId: "c1", channelSecret: SECRET, rawBody, signature: signLineBody(rawBody, SECRET), staff: new Set(["Ustaff"]) };
}
function destination(over: Partial<LineDestination> = {}): LineDestination {
  return {
    id: "d1", name: "bot", url: "https://bot.example.net/?key=hidden", kinds: ["message", "postback", "friend", "other"],
    includeStaff: false, enabled: true, lastOk: null, lastDetail: null, lastAt: null, ...over,
  };
}
const eventsOf = (body: Buffer) => JSON.parse(body.toString("utf8")).events;

describe("selectForDestination", () => {
  it("passes the original bytes and signature when every event matches", () => {
    const d = delivery([text("Uguest", "予約したい"), follow, beacon]);
    const selected = selectForDestination(d, destination())!;
    expect(selected.body).toBe(d.rawBody);
    expect(selected.signature).toBe(d.signature);
  });

  it("removes staff events and signs the new body with the same channel secret", () => {
    const { body, signature } = selectForDestination(delivery([text("Ustaff", "新メニュー"), text("Uguest", "こんにちは")]), destination())!;
    expect(eventsOf(body)).toEqual([text("Uguest", "こんにちは")]);
    expect(JSON.parse(body.toString()).destination).toBe("Ubot");
    expect(verifyLineSignature(body, signature, SECRET)).toBe(true);
  });

  it("keeps staff events and registration codes to itself unless asked", () => {
    const d = delivery([text("Ustaff", "新メニュー"), text("Unew", "登録 ABCD2345")]);
    expect(selectForDestination(d, destination())).toBeUndefined();
    expect(selectForDestination(d, destination({ includeStaff: true }))!.body).toBe(d.rawBody);
  });

  it("filters by kind, and treats unknown event types as other", () => {
    const d = delivery([text("Uguest", "a"), follow, beacon]);
    expect(eventsOf(selectForDestination(d, destination({ kinds: ["friend"] }))!.body)).toEqual([follow]);
    expect(eventsOf(selectForDestination(d, destination({ kinds: ["other"] }))!.body)).toEqual([beacon]);
    expect(selectForDestination(d, destination({ kinds: ["postback"] }))).toBeUndefined();
  });
});

describe("createLineForwarder", () => {
  const record = vi.fn(async () => undefined);
  const wait = vi.fn(async () => undefined);
  beforeEach(() => vi.clearAllMocks());

  it("retries temporary failures, then records success", async () => {
    const post = vi.fn().mockResolvedValueOnce({ ok: false, detail: "http_503", retryable: true }).mockResolvedValue({ ok: true, detail: "http_200", retryable: false });
    await createLineForwarder({ list: async () => [destination()], record, post, wait })(delivery([follow]));
    expect(post).toHaveBeenCalledTimes(2);
    expect(wait).toHaveBeenCalledWith(2000);
    expect(record).toHaveBeenCalledWith("d1", { ok: true, detail: "http_200" });
  });

  it("gives up after 3 attempts, does not retry a rejection, and never logs the URL or the content", async () => {
    const down = vi.fn(async () => ({ ok: false, detail: "timeout", retryable: true }));
    await createLineForwarder({ list: async () => [destination()], record, post: down, wait })(delivery([text("Uguest", "ひみつ")]));
    expect(down).toHaveBeenCalledTimes(3);
    const refused = vi.fn(async () => ({ ok: false, detail: "http_401", retryable: false }));
    await createLineForwarder({ list: async () => [destination()], record, post: refused, wait })(delivery([text("Uguest", "ひみつ")]));
    expect(refused).toHaveBeenCalledTimes(1);
    const logged = JSON.stringify(vi.mocked(log).mock.calls);
    expect(logged).toContain("line_forward_failed");
    expect(logged).not.toMatch(/ひみつ|bot\.example\.net|hidden|Uguest/);
  });

  it("sends to every enabled destination even while another one hangs", async () => {
    const sent: string[] = [];
    const post = async (url: string) => {
      if (url.includes("slow")) return new Promise<never>(() => undefined);
      sent.push(url);
      return { ok: true, detail: "http_200", retryable: false };
    };
    const list = async () => [
      destination({ id: "slow", url: "https://slow.example.net/" }),
      destination({ id: "off", url: "https://off.example.net/", enabled: false }),
      destination({ id: "ok", url: "https://ok.example.net/" }),
    ];
    const forward = createLineForwarder({ list, record, post, wait });
    for (let i = 0; i < 51; i++) {
      void forward(delivery([follow]));
      await new Promise((resolve) => setImmediate(resolve));
    }
    await vi.waitFor(() => expect(record).toHaveBeenCalledWith("slow", { ok: false, detail: "busy" }));
    expect(new Set(sent)).toEqual(new Set(["https://ok.example.net/"]));
    expect(sent).toHaveLength(51);
  });
});
