import { execFileSync } from "node:child_process";
import { expect, type Page, test } from "@playwright/test";

/**
 * 実ブラウザでの結合テスト。CIではPostgresサービスコンテナが毎回まっさらな状態で
 * 起動するため、「サーバー起動時の顧客設定ファイル先読み(preloadAllCustomerConfigs)
 * だけで、事前に一度もMCP/RESTを叩かれていない顧客を招待・登録できるか」を実質的に検証できる。
 */

function uniqueEmail(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`;
}

/** 運用者と同じコマンドで招待リンクを発行し、パス部分を返す。 */
function createInvitePath(customer = "admin"): string {
  const out = execFileSync(process.execPath, ["--import", "tsx", "scripts/create-invite.ts", customer], { encoding: "utf8" });
  const path = /\/register#invite=\S+/.exec(out)?.[0];
  if (!path) throw new Error(`招待リンクを取得できませんでした: ${out}`);
  return path;
}

async function fillRegisterForm(page: Page, email: string): Promise<void> {
  await page.getByLabel("メールアドレス").fill(email);
  await page.getByLabel("パスワード", { exact: true }).fill("hunter2hunter2");
  await page.getByLabel("パスワード（確認）").fill("hunter2hunter2");
  await page.getByRole("button", { name: "アカウントを作成" }).click();
}

async function register(page: Page, email: string, customer?: string): Promise<void> {
  await page.goto(createInvitePath(customer));
  await fillRegisterForm(page, email);
  await expect(page).toHaveURL(/\/connections/);
}

test.describe("顧客セルフサービスダッシュボード", () => {
  test("customers/admin/config.yaml の顧客は、一度もMCP/RESTを呼ばれていなくても新規登録できる", async ({ page }) => {
    const email = uniqueEmail("admin-e2e");

    await register(page, email);
  });

  test("招待リンクが無い・無効な場合は登録フォームが出ない", async ({ page }) => {
    await page.goto("/register");
    await expect(page.getByText("登録には招待リンクが必要です")).toBeVisible();
    await expect(page.getByLabel("メールアドレス")).toHaveCount(0);

    await page.goto("/login");
    await page.goto("/register#invite=no-such-invite");
    await expect(page.getByText("この招待リンクは無効か、期限切れ・使用済みです")).toBeVisible();
    await expect(page.getByLabel("メールアドレス")).toHaveCount(0);
  });

  test("招待リンクは1回しか使えない", async ({ page, browser }) => {
    const path = createInvitePath();
    await page.goto(path);
    await expect(page.getByText("の担当者として登録します")).toBeVisible();
    await fillRegisterForm(page, uniqueEmail("once-e2e"));
    await expect(page).toHaveURL(/\/connections/);

    const other = await (await browser.newContext()).newPage();
    await other.goto(new URL(path, page.url()).toString());
    await expect(other.getByText("この招待リンクは無効か、期限切れ・使用済みです")).toBeVisible();
  });

  test("SNS連携はログインした本人の顧客だけが始められる", async ({ page }) => {
    await page.goto("/oauth/instagram/start?customer=admin");
    await expect(page).toHaveURL(/\/login/);
    await expect(page.getByText("サービスの連携にはログインが必要です")).toBeVisible();

    await register(page, uniqueEmail("connect-e2e"));
    await page.goto("/oauth/instagram/start?customer=digitarod");
    await expect(page.getByText("別のお客様の連携です")).toBeVisible();
  });

  test("登録直後にログイン状態で連携ページと監査履歴ページを見られる", async ({ page }) => {
    const email = uniqueEmail("flow-e2e");

    await register(page, email, "sample-salon");

    await expect(page.getByRole("link", { name: "Instagramを連携する" })).toBeVisible();
    // 契約に含まれないサービスの連携ボタンは出さない
    await expect(page.getByRole("link", { name: "TikTokを連携する" })).toHaveCount(0);

    await page.goto("/audit");
    await expect(page).toHaveURL(/\/audit/);
  });

  test("ログアウト後は保護ページにアクセスするとログイン画面に戻される", async ({ page }) => {
    const email = uniqueEmail("logout-e2e");

    await register(page, email);

    await page.getByRole("button", { name: "ログアウト" }).click();
    await expect(page).toHaveURL(/\/login/);

    await page.goto("/connections");
    await expect(page).toHaveURL(/\/login/);
  });

  test("連携済みのサービスに、アカウントのIDと連携した日が出る", async ({ page }) => {
    // 本物の連携には各サービスの許可画面が必要なため、一覧の応答だけを差し替える
    await page.route("**/dashboard-api/connections", (route) =>
      route.fulfill({
        json: {
          connections: [
            { platform: "instagram", accountId: "17841400000000000", accountName: "sample_shop", connectedAt: "2027-01-01T03:00:00.000Z", expiresAt: "2099-01-01T00:00:00.000Z", autoRefresh: false },
            { platform: "google_business_profile", accountId: "100000000000000000000", accountName: "サンプル店", connectedAt: "2027-01-01T03:00:00.000Z", expiresAt: null, autoRefresh: true },
            { platform: "tiktok", accountId: "-000SampleOpenIdSampleOpenIdSampleOpenId", accountName: "sample", connectedAt: null, expiresAt: null, autoRefresh: true },
          ],
        },
      }),
    );
    await register(page, uniqueEmail("connection-id-e2e"));

    const main = page.getByRole("main");
    await expect(main.getByText("17841400000000000")).toBeVisible();
    await expect(main.getByText("2027年1月1日", { exact: true })).toHaveCount(2);
    await expect(main.getByText("-000SampleOpenIdSampleOpenIdSampleOpenId")).toBeVisible();
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT, fullPage: true });
  });

  test.describe("スマホの幅", () => {
    test.use({ viewport: { width: 390, height: 844 } });

    test("画面の下のメニューから移動し、ログアウトできる", async ({ page }) => {
      await register(page, uniqueEmail("mobile-menu-e2e"));
      const nav = page.getByRole("navigation", { name: "メインナビゲーション" });
      await nav.getByRole("link", { name: "実行履歴" }).click();
      await expect(page).toHaveURL(/\/audit/);

      await nav.getByRole("button", { name: "メニュー" }).click();
      await expect(nav.getByText("アウトプット")).toBeVisible();
      if (process.env.SHOT_MENU) await page.screenshot({ path: process.env.SHOT_MENU });
      await nav.getByRole("link", { name: "API設定" }).click();
      await expect(page).toHaveURL(/\/api-settings/);
      await expect(nav.getByText("アウトプット")).toHaveCount(0);

      await nav.getByRole("button", { name: "メニュー" }).click();
      await page.keyboard.press("Escape");
      await expect(nav.getByText("アウトプット")).toHaveCount(0);

      await nav.getByRole("button", { name: "メニュー" }).click();
      await nav.getByRole("button", { name: "ログアウト" }).click();
      await expect(page).toHaveURL(/\/login/);
    });
  });

  test("登録済みメールアドレスで正しいパスワードでログインできる", async ({ page }) => {
    const email = uniqueEmail("login-e2e");

    await register(page, email);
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

    await register(page, email);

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

    await register(page, email, "demo");

    const link = page.getByRole("link", { name: "TikTokを連携する" }).first();
    await expect(link).toHaveAttribute("href", "/oauth/tiktok/start?customer=demo");
  });

  test("ログイン画面のGoogleボタンは顧客ID無しでstartエンドポイントへリンクする", async ({ page }) => {
    await page.goto("/login");
    const link = page.getByRole("link", { name: "Googleでログイン" });
    await expect(link).toHaveAttribute("href", "/dashboard-api/auth/google/start");
  });

  test("登録画面のGoogleボタンは招待トークンを付与する", async ({ page }) => {
    const path = createInvitePath();
    await page.goto(path);
    const link = page.getByRole("link", { name: "Googleでログイン" });
    await expect(link).toHaveAttribute("href", `/dashboard-api/auth/google/start?invite=${path.split("invite=")[1]}`);
  });
});
