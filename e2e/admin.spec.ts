import { execFileSync } from "node:child_process";
import { expect, type Page, test } from "@playwright/test";

/** 管理者画面（specs/admin-console.md）。お店の追加 → 招待 → お店の人の登録 → 停止 → 再開を実ブラウザで通す。 */
const PASSWORD = "hunter2hunter2";
const unique = (prefix: string) => `${prefix}-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
const run = (script: string, ...args: string[]) =>
  execFileSync(process.execPath, ["--import", "tsx", script, ...args], { encoding: "utf8" });

async function register(page: Page, url: string, email: string): Promise<void> {
  await page.goto(url);
  await page.getByLabel("メールアドレス").fill(email);
  await page.getByLabel("パスワード", { exact: true }).fill(PASSWORD);
  await page.getByLabel("パスワード（確認）").fill(PASSWORD);
  await page.getByRole("button", { name: "アカウントを作成" }).click();
  await expect(page).toHaveURL(/\/connections/);
}

async function login(page: Page, email: string): Promise<void> {
  await page.goto("/login");
  await page.getByLabel("メールアドレス").fill(email);
  await page.getByLabel("パスワード").fill(PASSWORD);
  await page.getByRole("button", { name: "ログイン" }).click();
}

const inviteToAdminShop = () => /\/register#invite=\S+/.exec(run("scripts/create-invite.ts", "admin"))![0];

test("管理者がお店を追加・招待し、停止と再開ができる", async ({ page, browser }) => {
  const boss = `${unique("boss-e2e")}@example.com`;
  await register(page, inviteToAdminShop(), boss);
  await expect(page.getByRole("link", { name: "管理者" })).toHaveCount(0);
  run("scripts/set-admin.ts", "grant", boss);
  await page.reload();
  await page.getByRole("link", { name: "管理者" }).first().click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("お店の管理");

  const name = unique("E2E商店");
  await page.getByRole("button", { name: "お店を追加" }).click();
  await page.getByRole("textbox", { name: "店名" }).fill(name);
  await page.getByRole("checkbox", { name: /^Instagram/ }).check();
  await page.getByRole("checkbox", { name: /スタッフがLINEで/ }).check();
  await page.getByRole("button", { name: "追加する" }).click();
  const card = page.getByRole("article", { name });
  await expect(card.getByText("未登録")).toBeVisible();

  await card.getByRole("button", { name: "招待リンクを発行" }).click();
  const url = await card.getByLabel("招待リンク").innerText();

  // お店の人: 招待リンクから登録し、選んだ機能だけが使える。管理者画面は見えない。
  const shop = await (await browser.newContext()).newPage();
  const owner = `${unique("owner-e2e")}@example.com`;
  await register(shop, url, owner);
  await expect(shop.getByText(name)).toBeVisible();
  await expect(shop.getByRole("link", { name: "チャット設定" }).first()).toBeVisible();
  await expect(shop.getByRole("link", { name: "管理者" })).toHaveCount(0);
  await shop.goto("/admin");
  await expect(shop.getByText("ページが見つかりませんでした")).toBeVisible();
  expect((await shop.request.get("/dashboard-api/admin/customers")).status()).toBe(404);

  await page.reload();
  await expect(card.getByText(owner)).toBeVisible();
  await card.getByRole("button", { name: "利用を停止" }).click();
  await card.getByRole("button", { name: "停止する" }).click();
  await expect(card.getByText("停止中")).toBeVisible();
  await shop.goto("/connections");
  await expect(shop).toHaveURL(/\/login/);
  await login(shop, owner);
  await expect(shop.getByText("このお店の利用は停止されています")).toBeVisible();

  await card.getByRole("button", { name: "利用を再開" }).click();
  await expect(card.getByText("利用中")).toBeVisible();
  // 停止前のログインがそのまま戻る（再ログインは API テストで確認している）
  await shop.goto("/connections");
  await expect(shop.getByText(name)).toBeVisible();
});
