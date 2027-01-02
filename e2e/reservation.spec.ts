import { execFileSync } from "node:child_process";
import { expect, test } from "@playwright/test";

/**
 * LINE予約の設定（specs/line-reservation.md §9）。LINEとGoogleには接続しない。
 * 予約のやり取りは interfaces/reservation の統合テストで確かめる。
 */
test("LINE予約の設定を保存でき、準備が足りなければ受付を始められない", async ({ page }) => {
  const out = execFileSync(process.execPath, ["--import", "tsx", "scripts/create-invite.ts", "sample-salon"], { encoding: "utf8" });
  await page.goto(/\/register#invite=\S+/.exec(out)![0]);
  await page.getByLabel("メールアドレス").fill(`reserve-e2e-${Date.now()}@example.com`);
  await page.getByLabel("パスワード", { exact: true }).fill("hunter2hunter2");
  await page.getByLabel("パスワード（確認）").fill("hunter2hunter2");
  await page.getByRole("button", { name: "アカウントを作成" }).click();
  await expect(page).toHaveURL(/\/connections/);
  await expect(page.getByRole("link", { name: "Googleカレンダーを連携する" })).toBeVisible();

  await page.goto("/chat");
  await page.getByRole("link", { name: "LINE予約を設定する" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("LINE予約");
  await expect(page.getByText("Googleカレンダーがまだつながっていません")).toBeVisible();

  // 前の実行で保存した分が残っていても、同じ状態から始める
  while (await page.getByRole("button", { name: "削除" }).count()) await page.getByRole("button", { name: "削除" }).first().click();
  await page.getByRole("button", { name: "メニューを追加" }).click();
  await page.getByRole("button", { name: "設定を保存" }).click();
  await expect(page.getByText("メニューの名前を入力してください")).toBeVisible();
  const menu = page.getByRole("listitem", { name: "メニュー1" });
  await menu.getByLabel("名前").fill("カット");
  await menu.getByLabel("料金（円）").fill("4000");
  const monday = page.getByLabel("月曜日に営業する");
  await page.getByLabel(/^ほかに空きを調べる/).pressSequentially("a@example.com,b@example.com");
  await monday.uncheck();
  await page.getByLabel("日曜日の終わり").fill("18:30");
  await page.getByLabel("前後に空ける準備時間").selectOption("15");
  await page.getByRole("button", { name: "設定を保存" }).click();
  await expect(page.getByText("保存しました。")).toBeVisible();

  await page.reload();
  await expect(menu.getByLabel("名前")).toHaveValue("カット");
  await expect(monday).not.toBeChecked();
  await expect(page.getByLabel(/^ほかに空きを調べる/)).toHaveValue("a@example.com,b@example.com");
  await expect(page.getByLabel("日曜日の終わり")).toHaveValue("18:30");
  await expect(page.getByLabel("前後に空ける準備時間")).toHaveValue("15");
  if (process.env.E2E_SHOT_RESERVATION) await page.screenshot({ path: process.env.E2E_SHOT_RESERVATION, fullPage: true, animations: "disabled" });

  await page.getByRole("button", { name: "保存して受付を始める" }).click();
  await expect(page.getByText(/^先に「/)).toBeVisible();
  await expect(page.getByText("停止中")).toBeVisible();
  await page.getByLabel(/^ほかに空きを調べる/).fill("");
  await monday.check();
  await page.getByRole("button", { name: "設定を保存" }).click();
  await expect(page.getByText("保存しました。")).toBeVisible();
});

test("Notionの表と列を選んで、記録とメニューの読み込みを設定できる", async ({ page }) => {
  const out = execFileSync(process.execPath, ["--import", "tsx", "scripts/create-invite.ts", "sample-salon"], { encoding: "utf8" });
  await page.goto(/\/register#invite=\S+/.exec(out)![0]);
  await page.getByLabel("メールアドレス").fill(`notion-e2e-${Date.now()}@example.com`);
  await page.getByLabel("パスワード", { exact: true }).fill("hunter2hunter2");
  await page.getByLabel("パスワード（確認）").fill("hunter2hunter2");
  await page.getByRole("button", { name: "アカウントを作成" }).click();
  await expect(page.getByRole("link", { name: "Notionを連携する" })).toBeVisible();
  await page.goto("/reservation");
  await expect(page.getByText("Notionがまだつながっていません")).toBeVisible();

  // Notionには接続しないので、連携した後の応答だけ差し替える。サーバー側は interfaces/dashboard-api の統合テストで確かめる
  const base = await (await page.request.get("/dashboard-api/reservation")).json();
  const notion = { connected: true, record: null as unknown, recordFailures: 0, menus: null as unknown, menusSyncedAt: null as string | null, menusError: null as string | null };
  const source = { id: "1".repeat(32), name: "予約の表" };
  const columns = [
    { id: "title", name: "お名前", type: "title" },
    { id: "d", name: "日時", type: "date" },
    { id: "n", name: "番号", type: "rich_text" },
    { id: "s", name: "状態", type: "status", options: ["来店予定", "中止"] },
    { id: "m", name: "所要時間", type: "number" },
  ];
  await page.route("**/dashboard-api/reservation**", (route) => route.fulfill({ json: { ...base, notion } }));
  await page.route("**/dashboard-api/reservation/notion/**", async (route) => {
    const url = route.request().url();
    if (url.endsWith("/sources")) return route.fulfill({ json: { sources: [source] } });
    if (url.includes("/sources/")) return route.fulfill({ json: { ...source, columns } });
    const { config } = route.request().postDataJSON();
    const saved = config && { ...config, sourceName: source.name };
    if (url.endsWith("/record")) notion.record = saved;
    else Object.assign(notion, { menus: saved, menusSyncedAt: "2027-01-02T03:00:00Z", menusError: "読み込めなかったメニュー: カラー。" });
    const menus = config ? [{ id: "a", name: "カット", minutes: 60, price: 4000, active: true }] : [];
    return route.fulfill({ json: { ...base, options: { ...base.options, menus }, notion } });
  });
  await page.reload();

  const record = page.getByRole("region", { name: "予約の記録" });
  await record.getByRole("button", { name: "記録する表を選ぶ" }).click();
  await record.getByLabel("使う表").selectOption({ label: "予約の表" });
  await expect(record.getByLabel("お名前")).toHaveValue("title");
  await expect(record.getByLabel("予約番号")).toHaveValue("n");
  await record.getByRole("button", { name: "この表に記録する" }).click();
  await expect(record.getByText("入れる言葉を決めてください")).toBeVisible();
  await record.getByLabel("予約した時に入れる言葉").selectOption("来店予定");
  await record.getByLabel("取り消した時に入れる言葉").selectOption("中止");
  if (process.env.E2E_SHOT_NOTION) await page.screenshot({ path: process.env.E2E_SHOT_NOTION, fullPage: true, animations: "disabled" });
  await record.getByRole("button", { name: "この表に記録する" }).click();
  await expect(record.getByText("「予約の表」に記録しています")).toBeVisible();
  expect(notion.record).toMatchObject({ columns: { name: "title", date: "d", number: "n", menu: null, status: "s" }, statusNames: { booked: "来店予定", cancelled: "中止" } });

  const menus = page.getByRole("region", { name: "メニューの読み込み" });
  await menus.getByRole("button", { name: "読み込む表を選ぶ" }).click();
  await menus.getByLabel("使う表").selectOption({ label: "予約の表" });
  await expect(menus.getByLabel("所要時間（分）")).toHaveValue("m");
  await menus.getByRole("button", { name: "この表から読み込む" }).click();
  await expect(menus.getByText("読み込めなかったメニュー")).toBeVisible();
  await expect(page.getByText("カット（60分・4,000円）")).toBeVisible();
  await expect(page.getByRole("button", { name: "メニューを追加" })).toHaveCount(0);
});
