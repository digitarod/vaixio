import { describe, expect, it, vi } from "vitest";

/** 保存した後にドメインの向き先が内部のアドレスへ変わっても、接続しないこと（specs/line-webhook-forwarding.md §4）。 */
const answers: Array<{ address: string; family: number }> = [];
vi.mock("node:dns", async (original) => ({
  ...(await original<typeof import("node:dns")>()),
  lookup: (_host: string, _options: unknown, callback: (err: null, found: typeof answers) => void) => callback(null, answers),
}));
const { postToDestination } = await import("./forward-target.js");

describe("postToDestination name resolution", () => {
  it.each([
    [[{ address: "127.0.0.1", family: 4 }]],
    [[{ address: "8.8.8.8", family: 4 }, { address: "10.0.0.5", family: 4 }]],
    [[{ address: "::ffff:169.254.169.254", family: 6 }]],
  ])("refuses %j", async (found) => {
    answers.splice(0, answers.length, ...found);
    expect(await postToDestination("https://rebind.example.net/", Buffer.from("{}"), "sig")).toEqual({ ok: false, detail: "blocked_address", retryable: false });
  });
});
