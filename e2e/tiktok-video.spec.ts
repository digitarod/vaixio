import { execFileSync } from "node:child_process";
import { expect, test } from "@playwright/test";

/**
 * 動画ファイルの選択（specs/dashboard-post.md）。分割して送る・一時公開・予約の登録は本物を使う。
 * TikTokには接続しないので、投稿先アカウントの応答だけを置き換える。
 */
test("動画ファイルを選んで、下書きを予約できる", async ({ page }) => {
  const out = execFileSync(process.execPath, ["--import", "tsx", "scripts/create-invite.ts", "demo"], { encoding: "utf8" });
  await page.goto(/\/register#invite=\S+/.exec(out)![0]);
  await page.getByLabel("メールアドレス").fill(`video-e2e-${Date.now()}@example.com`);
  await page.getByLabel("パスワード", { exact: true }).fill("hunter2hunter2");
  await page.getByLabel("パスワード（確認）").fill("hunter2hunter2");
  await page.getByRole("button", { name: "アカウントを作成" }).click();
  await expect(page).toHaveURL(/\/connections/);

  await page.route("**/dashboard-api/tools/tiktok.creator.info", (route) =>
    route.fulfill({ json: { ok: true, data: { creatorNickname: "Demo", privacyLevelOptions: ["SELF_ONLY"], maxVideoPostDurationSec: 600 }, trace_id: "t" } }),
  );
  await page.goto("/post");
  const input = page.getByLabel(/^動画（/);

  await input.setInputFiles({ name: "memo.mp4", mimeType: "video/mp4", buffer: Buffer.alloc(100, 1) });
  await expect(page.getByText(/MP4かMOVの動画を選んでください/)).toBeVisible();

  const bytes = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypisom"), Buffer.alloc(12 * 1024 * 1024, 7)]);
  await input.setInputFiles({ name: "春の新作.mp4", mimeType: "video/mp4", buffer: bytes });
  await expect(page.getByText("動画の準備ができました")).toBeVisible();

  const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
  const local = new Date(tomorrow.getTime() - tomorrow.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
  await page.getByLabel("予約日時（任意）").fill(local);
  const scheduled = page.waitForRequest((req) => req.url().endsWith("/tools/vaixio.post.schedule") && req.postDataJSON().dry_run === false);
  await page.getByRole("button", { name: "内容を確認" }).click();
  await expect(page.getByLabel("投稿内容の確認")).toContainText("春の新作.mp4");
  if (process.env.E2E_SHOT_VIDEO) {
    await page.screenshot({ path: process.env.E2E_SHOT_VIDEO, fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: process.env.E2E_SHOT_VIDEO.replace(".png", "-sp.png"), fullPage: true });
  }
  await page.getByRole("button", { name: "予約する" }).click();
  await expect(page.getByLabel("予約一覧", { exact: true })).toContainText("TikTok 下書き: 春の新作.mp4");

  // TikTokが取りに来るURLは、ログインなしで元の動画をそのまま返す
  const videoUrl = (await scheduled).postDataJSON().args.video_url as string;
  expect(videoUrl).toMatch(/^https:\/\/video\.example\.com\/media\/video\//);
  const res = await fetch(new URL(new URL(videoUrl).pathname, page.url()));
  expect(res.headers.get("content-type")).toBe("video/mp4");
  expect(Buffer.from(await res.arrayBuffer()).equals(bytes)).toBe(true);
});
