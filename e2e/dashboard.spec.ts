import { expect, test } from "@playwright/test";

/**
 * 実ブラウザでの結合テスト。CIではPostgresサービスコンテナが毎回まっさらな状態で
 * 起動するため、「サーバー起動時の顧客設定ファイル先読み(preloadAllCustomerConfigs)
 * だけで、事前に一度もMCP/RESTを叩かれていない顧客が登録できるか」を実質的に検証できる。
 */

function uniqueEmail(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`;
}

test.describe("顧客セルフサービスダッシュボード", () => {
  test("customers/admin/config.yaml の顧客は、一度もMCP/RESTを呼ばれていなくても新規登録できる", async ({ page }) => {
    const email = uniqueEmail("admin-e2e");

    await page.goto("/register");
    await page.getByLabel("お客様ID").fill("admin");
    await page.getByLabel("メールアドレス").fill(email);
    await page.getByLabel("パスワード", { exact: true }).fill("hunter2hunter2");
    await page.getByLabel("パスワード（確認）").fill("hunter2hunter2");
    await page.getByRole("button", { name: "アカウントを作成" }).click();

    await expect(page).toHaveURL(/\/connections/);
  });

  test("存在しないお客様IDでは明確なエラーメッセージが出る", async ({ page }) => {
    await page.goto("/register");
    await page.getByLabel("お客様ID").fill("no-such-customer-slug");
    await page.getByLabel("メールアドレス").fill(uniqueEmail("unknown"));
    await page.getByLabel("パスワード", { exact: true }).fill("hunter2hunter2");
    await page.getByLabel("パスワード（確認）").fill("hunter2hunter2");
    await page.getByRole("button", { name: "アカウントを作成" }).click();

    await expect(page.getByText("そのお客様IDはまだ登録されていません")).toBeVisible();
    await expect(page).toHaveURL(/\/register/);
  });

  test("登録直後にログイン状態で連携ページと監査履歴ページを見られる", async ({ page }) => {
    const email = uniqueEmail("flow-e2e");

    await page.goto("/register");
    await page.getByLabel("お客様ID").fill("admin");
    await page.getByLabel("メールアドレス").fill(email);
    await page.getByLabel("パスワード", { exact: true }).fill("hunter2hunter2");
    await page.getByLabel("パスワード（確認）").fill("hunter2hunter2");
    await page.getByRole("button", { name: "アカウントを作成" }).click();
    await expect(page).toHaveURL(/\/connections/);

    await expect(page.getByText("Instagramを連携する")).toBeVisible();

    await page.goto("/audit");
    await expect(page).toHaveURL(/\/audit/);
  });

  test("ログアウト後は保護ページにアクセスするとログイン画面に戻される", async ({ page }) => {
    const email = uniqueEmail("logout-e2e");

    await page.goto("/register");
    await page.getByLabel("お客様ID").fill("admin");
    await page.getByLabel("メールアドレス").fill(email);
    await page.getByLabel("パスワード", { exact: true }).fill("hunter2hunter2");
    await page.getByLabel("パスワード（確認）").fill("hunter2hunter2");
    await page.getByRole("button", { name: "アカウントを作成" }).click();
    await expect(page).toHaveURL(/\/connections/);

    await page.getByRole("button", { name: "ログアウト" }).click();
    await expect(page).toHaveURL(/\/login/);

    await page.goto("/connections");
    await expect(page).toHaveURL(/\/login/);
  });

  test("登録済みメールアドレスで正しいパスワードでログインできる", async ({ page }) => {
    const email = uniqueEmail("login-e2e");

    await page.goto("/register");
    await page.getByLabel("お客様ID").fill("admin");
    await page.getByLabel("メールアドレス").fill(email);
    await page.getByLabel("パスワード", { exact: true }).fill("hunter2hunter2");
    await page.getByLabel("パスワード（確認）").fill("hunter2hunter2");
    await page.getByRole("button", { name: "アカウントを作成" }).click();
    await page.getByRole("button", { name: "ログアウト" }).click();

    await page.goto("/login");
    await page.getByLabel("メールアドレス").fill(email);
    await page.getByLabel("パスワード").fill("hunter2hunter2");
    await page.getByRole("button", { name: "ログイン" }).click();

    await expect(page).toHaveURL(/\/connections/);
  });

  test("利用規約・プライバシーポリシーはログインせずに日英で見られる", async ({ page }) => {
    await page.goto("/login");
    await page.getByRole("link", { name: "プライバシーポリシー" }).click();
    await expect(page).toHaveURL(/\/privacy/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("VAIXIO プライバシーポリシー");
    await page.getByRole("link", { name: "English" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("VAIXIO Privacy Policy");

    await page.goto("/terms?lang=en");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("VAIXIO Terms of Service");
  });

  test("投稿画面: 投稿ツールが許可されていない顧客には有効でない旨が表示される", async ({ page }) => {
    const email = uniqueEmail("post-e2e");

    await page.goto("/register");
    await page.getByLabel("お客様ID").fill("admin");
    await page.getByLabel("メールアドレス").fill(email);
    await page.getByLabel("パスワード", { exact: true }).fill("hunter2hunter2");
    await page.getByLabel("パスワード（確認）").fill("hunter2hunter2");
    await page.getByRole("button", { name: "アカウントを作成" }).click();
    await expect(page).toHaveURL(/\/connections/);

    await page.getByRole("link", { name: "投稿" }).first().click();
    await expect(page).toHaveURL(/\/post/);
    // admin の allowed_tools は診断系のみなので、ツール一覧APIの結果から「無効」表示になる
    await expect(page.getByText("この契約では投稿機能が有効になっていません")).toBeVisible();

    // ダッシュボード許可リスト外のツールはAPIで拒否される
    const res = await page.request.post("/dashboard-api/tools/vaixio.replay", { data: {} });
    expect(res.status()).toBe(404);
  });

  test("連携ページにTikTok連携リンクが顧客IDつきで表示される", async ({ page }) => {
    const email = uniqueEmail("tiktok-e2e");

    await page.goto("/register");
    await page.getByLabel("お客様ID").fill("admin");
    await page.getByLabel("メールアドレス").fill(email);
    await page.getByLabel("パスワード", { exact: true }).fill("hunter2hunter2");
    await page.getByLabel("パスワード（確認）").fill("hunter2hunter2");
    await page.getByRole("button", { name: "アカウントを作成" }).click();
    await expect(page).toHaveURL(/\/connections/);

    const link = page.getByRole("link", { name: "TikTokを連携する" }).first();
    await expect(link).toHaveAttribute("href", "/oauth/tiktok/start?customer=admin");
  });

  test("ログイン画面のGoogleボタンは顧客ID無しでstartエンドポイントへリンクする", async ({ page }) => {
    await page.goto("/login");
    const link = page.getByRole("link", { name: "Googleでログイン" });
    await expect(link).toHaveAttribute("href", "/dashboard-api/auth/google/start");
  });

  test("登録画面のGoogleボタンはお客様ID入力欄の値をcustomer_slugとして付与する", async ({ page }) => {
    await page.goto("/register");
    await page.getByLabel("お客様ID").fill("admin");
    const link = page.getByRole("link", { name: "Googleでログイン" });
    await expect(link).toHaveAttribute("href", "/dashboard-api/auth/google/start?customer_slug=admin");
  });
});
