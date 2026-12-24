import { execFileSync } from "node:child_process";
import { expect, type Page, test } from "@playwright/test";

/**
 * 写真投稿（specs/dashboard-photo-post.md）。写真の変換・アップロード・一時公開URLは本物を使う。
 * Instagram/Googleには接続しないので、連携状態と投稿の応答だけを置き換える。
 */
async function register(page: Page, customer: string): Promise<void> {
  const out = execFileSync(process.execPath, ["--import", "tsx", "scripts/create-invite.ts", customer], { encoding: "utf8" });
  await page.goto(/\/register#invite=\S+/.exec(out)![0]);
  await page.getByLabel("メールアドレス").fill(`photo-e2e-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`);
  await page.getByLabel("パスワード", { exact: true }).fill("hunter2hunter2");
  await page.getByLabel("パスワード（確認）").fill("hunter2hunter2");
  await page.getByRole("button", { name: "アカウントを作成" }).click();
  await expect(page).toHaveURL(/\/connections/);
}

/** ブラウザで描いた、透明部分のあるPNG。 */
async function png(page: Page, width: number, height: number): Promise<Buffer> {
  // ルートのtsconfigはブラウザの型（document等）を持たないため、文字列で渡す
  const base64 = await page.evaluate<string>(`(() => {
    const canvas = Object.assign(document.createElement("canvas"), { width: ${width}, height: ${height} });
    const context = canvas.getContext("2d");
    context.fillStyle = "#c06";
    context.fillRect(0, 0, ${width} / 2, ${height});
    return canvas.toDataURL("image/png").split(",")[1];
  })()`);
  return Buffer.from(base64, "base64");
}

test("写真を選んで確認し、投稿先へ送れる", async ({ page }) => {
  await register(page, "sample-salon");
  await page.route("**/dashboard-api/photo-post/options", (route) =>
    route.fulfill({ json: { targets: [{ target: "instagram", connected: true, accountName: "sample_salon" }] } }),
  );
  await page.getByRole("link", { name: "投稿" }).first().click();
  await expect(page.getByText("@sample_salon")).toBeVisible();

  const input = page.getByLabel(/^写真（/);
  await input.setInputFiles({ name: "small.png", mimeType: "image/png", buffer: await png(page, 200, 200) });
  await expect(page.getByText("「small.png」は小さすぎます")).toBeVisible();

  const uploads: Array<{ id: string; width: number; height: number }> = [];
  page.on("response", async (res) => {
    if (res.url().endsWith("/dashboard-api/photos") && res.status() === 201) uploads.push(await res.json());
  });
  await input.setInputFiles([
    { name: "a.png", mimeType: "image/png", buffer: await png(page, 3000, 2400) },
    { name: "b.png", mimeType: "image/png", buffer: await png(page, 1000, 1000) },
  ]);
  await expect(page.getByAltText("2枚目")).toBeVisible();
  await expect.poll(() => uploads.map(({ width, height }) => [width, height])).toEqual([[2160, 1728], [1000, 1000]]);

  // 投稿先のサービスが取りに来るURLは、ログインなしでJPEGを返す
  const media = await fetch(new URL(`/media/${uploads[0].id}`, page.url()));
  expect(media.status).toBe(200);
  expect(media.headers.get("content-type")).toBe("image/jpeg");

  await page.getByLabel(/投稿文/).fill("新しい髪型です #サンプル");
  const bodies: Array<Record<string, unknown>> = [];
  await page.route("**/dashboard-api/photo-post", (route) => {
    bodies.push(route.request().postDataJSON());
    return route.fulfill({ json: { status: "posted", results: [{ target: "instagram", ok: true }] } });
  });
  await page.getByRole("button", { name: "内容を確認" }).click();
  await expect(page.getByLabel("投稿内容の確認")).toContainText("写真2枚をまとめた投稿");
  if (process.env.E2E_SHOT_PHOTO) {
    await page.screenshot({ path: process.env.E2E_SHOT_PHOTO, fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: process.env.E2E_SHOT_PHOTO.replace(".png", "-sp.png"), fullPage: true });
  }
  await page.getByRole("button", { name: "投稿する" }).click();
  await expect(page.getByLabel("投稿の結果")).toContainText("Instagram: 投稿しました");
  await expect(page.getByAltText("1枚目")).toHaveCount(0);
  expect(bodies.map((b) => b.dry_run)).toEqual([true, false]);
  expect(bodies[1]).toMatchObject({ photo_ids: uploads.map((u) => u.id), targets: ["instagram"] });
});

test("未連携のお店には、連携への案内を出す（本物のAPI）", async ({ page }) => {
  await register(page, "sample-salon");
  await page.goto("/post");
  await expect(page.getByRole("checkbox", { name: "Instagram" })).toBeDisabled();
  await expect(page.getByText("未連携です").first()).toBeVisible();
});
