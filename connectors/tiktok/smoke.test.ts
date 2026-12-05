import { describe, expect, it } from "vitest";
import adapter from "./adapter.js";

/**
 * §7 Smoke: 実API疎通。通常のCI(fixtureテスト)では実行しない。
 *   RUN_SMOKE=1 TIKTOK_SMOKE_CUSTOMER=<slug> TIKTOK_SMOKE_PHOTO_URL=<所有確認済みURL> npm run smoke -- tiktok
 * 事前に /oauth/tiktok/start?customer=<slug> で「非公開設定のテスト用TikTokアカウント」を連携しておくこと。
 * inbox画像投稿はTikTokアプリの受信箱に下書きが届くだけで、公開はされない。
 */
const customer = process.env.TIKTOK_SMOKE_CUSTOMER;
const photoUrl = process.env.TIKTOK_SMOKE_PHOTO_URL;
const runSmoke = process.env.RUN_SMOKE === "1" && customer ? describe : describe.skip;
const ctx = { traceId: "tr_smoke", customer: customer ?? "", dryRun: false };

runSmoke("tiktok adapter (smoke)", () => {
  it("healthCheck is healthy", async () => {
    expect((await adapter.healthCheck()).healthy).toBe(true);
  });

  it("tiktok.creator.info reaches the real API", async () => {
    const result = await adapter.invoke("tiktok.creator.info", {}, ctx);
    expect(result).toMatchObject({ ok: true });
  });

  it.runIf(Boolean(photoUrl))("inbox photo post → status", async () => {
    const created = await adapter.invoke(
      "tiktok.post.create",
      { mode: "inbox", media_type: "photo", photo_urls: [photoUrl], title: "VAIXIO smoke" },
      ctx,
    );
    expect(created).toMatchObject({ ok: true });
    if (!created.ok) return;
    const { publish_id } = created.data as { publish_id: string };
    const status = await adapter.invoke("tiktok.post.status", { publish_id }, ctx);
    expect(status).toMatchObject({ ok: true });
  }, 30_000);
});
