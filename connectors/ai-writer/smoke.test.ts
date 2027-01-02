import { describe, expect, it } from "vitest";
import adapter from "./adapter.js";

/** §7 Smoke: 実API疎通（料金がかかる）。ANTHROPIC_API_KEY を設定し `npm run smoke -- ai-writer` で実行する。 */
const runSmoke = process.env.RUN_SMOKE === "1" && process.env.ANTHROPIC_API_KEY ? describe : describe.skip;

runSmoke("ai_writer adapter (smoke)", () => {
  it("writes a reply to a review", async () => {
    const ctx = { traceId: "tr_smoke", customer: "smoke", dryRun: false };
    const result = await adapter.invoke("ai_writer.review_reply.suggest", { rating: 2, comment: "料理はおいしかったのですが、30分待ちました。" }, ctx);
    expect(result).toMatchObject({ ok: true, data: { reply: expect.any(String) } });
  }, 60_000);
});
