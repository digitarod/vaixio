import { execFileSync } from "node:child_process";
import { expect, test } from "@playwright/test";

/**
 * AIの自動応答の設定（specs/line-ai-answer.md §12）。LINE・Google・Claudeには接続しない。
 * 質問への返事は interfaces/answer の統合テストで確かめる。
 */
test("質問と答えを保存し、資料を読み込み、試してから始められる", async ({ page }) => {
  const out = execFileSync(process.execPath, ["--import", "tsx", "scripts/create-invite.ts", "sample-salon"], { encoding: "utf8" });
  await page.goto(/\/register#invite=\S+/.exec(out)![0]);
  await page.getByLabel("メールアドレス").fill(`answer-e2e-${Date.now()}@example.com`);
  await page.getByLabel("パスワード", { exact: true }).fill("hunter2hunter2");
  await page.getByLabel("パスワード（確認）").fill("hunter2hunter2");
  await page.getByRole("button", { name: "アカウントを作成" }).click();
  await expect(page).toHaveURL(/\/connections/);
  await page.goto("/chat");
  await page.getByRole("link", { name: "自動応答を設定する" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("AIの自動応答");
  await expect(page.getByText("停止中")).toBeVisible();

  // 前の実行で保存した分が残っていても、同じ状態から始める
  while (await page.getByRole("button", { name: "削除" }).count()) await page.getByRole("button", { name: "削除" }).first().click();
  await page.getByRole("button", { name: "質問を追加" }).click();
  const item = page.getByRole("listitem", { name: "質問1" });
  await item.getByLabel("質問").fill("駐車場はありますか？");
  await page.getByRole("button", { name: "設定を保存" }).click();
  await expect(page.getByText("質問と答えの両方を入力してください")).toBeVisible();
  await item.getByLabel("答え").fill("店の前に2台分あります");
  await page.getByLabel("文章の雰囲気").selectOption("friendly");
  await page.getByRole("button", { name: "設定を保存" }).click();
  await expect(page.getByText("保存しました。")).toBeVisible();
  await page.reload();
  await expect(item.getByLabel("答え")).toHaveValue("店の前に2台分あります");
  await expect(page.getByLabel("文章の雰囲気")).toHaveValue("friendly");

  await page.getByRole("button", { name: "保存して自動応答を始める" }).click();
  await expect(page.getByText(/^先に「LINE設定」で/)).toBeVisible();
  await page.getByRole("button", { name: "スプレッドシートを追加" }).click();
  await page.getByLabel("スプレッドシートのリンク").fill("https://example.com/sheet");
  await page.getByRole("button", { name: "このシートを読み込む" }).click();
  await expect(page.getByText(/spreadsheets\/d\/ で始まるリンク/)).toBeVisible();

  // ここから先は外部のサービスが要るので、応答だけ差し替える。サーバー側は interfaces/dashboard-api の統合テストで確かめる
  const base = await (await page.request.get("/dashboard-api/ai-answer")).json();
  const sheet = { id: "s1", kind: "sheet", url: "https://docs.google.com/spreadsheets/d/x", name: "よくある質問 - シート1", content: "- 質問: Wi-Fiは？ / 答え: あります", syncedAt: "2027-01-02T03:00:00Z", error: null };
  const now = { ...base, lineConnected: true, aiReady: true, staffCount: 1, forwarding: true, notion: { connected: true }, sources: [] as unknown[], paused: 1, questions: [{ id: "q1", question: "ペットは入れますか？", createdAt: "2027-01-02T03:00:00Z" }] };
  const table = { id: "1".repeat(32), name: "お店の情報" };
  await page.route("**/dashboard-api/ai-answer**", async (route) => {
    const request = route.request();
    if (request.method() === "PUT") {
      const { enabled, options, forwardingChecked } = request.postDataJSON();
      if (enabled && !forwardingChecked) return route.fulfill({ status: 409, json: { error: "ANSWER_PROBLEM", message: "確認にチェックを付けてください" } });
      Object.assign(now, { enabled, options });
    }
    return route.fulfill({ json: now });
  });
  await page.route("**/dashboard-api/ai-answer/**", async (route) => {
    const url = route.request().url();
    if (url.endsWith("/notion/sources")) return route.fulfill({ json: { sources: [table] } });
    if (url.includes("/notion/sources/")) return route.fulfill({ json: { ...table, columns: [{ id: "a", name: "項目" }, { id: "b", name: "内容" }] } });
    if (url.endsWith("/try")) return route.fulfill({ json: { kindText: "資料で答えられる質問", message: "店の前に2台分あります。" } });
    if (url.endsWith("/resume")) now.paused = 0;
    else if (url.includes("/questions/")) now.questions = [];
    else if (route.request().method() === "POST") {
      const { config } = route.request().postDataJSON();
      now.sources.push(config.kind === "sheet" ? sheet : { ...sheet, id: "s2", kind: "notion", url: null, name: `${table.name}（${config.columnIds.join()}）`, error: "Notionから読み込めませんでした。" });
    }
    return route.fulfill({ json: now });
  });
  await page.reload();
  await page.getByRole("button", { name: "スプレッドシートを追加" }).click();
  await page.getByLabel("スプレッドシートのリンク").fill(sheet.url);
  await page.getByRole("button", { name: "このシートを読み込む" }).click();
  await page.getByRole("group", { name: sheet.name }).getByText("AIに渡す内容を見る").click();
  await expect(page.getByText(sheet.content)).toBeVisible();
  await page.getByRole("button", { name: "Notionの表を追加" }).click();
  await page.getByLabel("Notionの表", { exact: true }).selectOption(table.id);
  await page.getByLabel("内容", { exact: true }).check();
  await page.getByRole("button", { name: "この表を読み込む" }).click();
  await expect(page.getByRole("group", { name: "お店の情報（b）" })).toContainText("前の内容で答えています");

  await page.getByLabel("お客様からの質問").fill("車で行けますか");
  await page.getByRole("button", { name: "答えを見る" }).click();
  await expect(page.getByRole("status")).toContainText("店の前に2台分あります。");

  await page.getByRole("button", { name: "答えを書く" }).click();
  await expect(page.getByRole("listitem", { name: "質問2" }).getByLabel("質問")).toHaveValue("ペットは入れますか？");
  await page.getByRole("listitem", { name: "質問2" }).getByLabel("答え").fill("入れます");
  await page.getByRole("button", { name: "保存して自動応答を始める" }).click();
  await expect(page.getByText("確認にチェックを付けてください")).toBeVisible();
  await page.getByLabel(/質問に自動で返事をしないことを確かめました/).check();
  if (process.env.E2E_SHOT_ANSWER) await page.screenshot({ path: process.env.E2E_SHOT_ANSWER, fullPage: true, animations: "disabled" });
  await page.getByRole("button", { name: "保存して自動応答を始める" }).click();
  await expect(page.getByText("動いています")).toBeVisible();
  await page.getByRole("button", { name: "一覧から消す" }).click();
  await expect(page.getByText("まだありません。")).toBeVisible();
  await page.getByRole("button", { name: "全員の自動の返事を再開" }).click();
  await expect(page.getByText(/自動の返事を休んでいるお客様/)).toBeHidden();
});
