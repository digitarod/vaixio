import { execFileSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { createServer, type Server } from "node:http";
import { expect, type Page, test } from "@playwright/test";

/**
 * LINE設定（specs/dashboard-line-settings.md）。実際のLINEには接続せず、模擬サーバーを
 * playwright.config.ts の LINE_API_BASE_URL で待ち受ける。sample-salon はLINEのツールが許可済み。
 */
const CUSTOMER = "sample-salon";
const TOKEN = "e2e-access-token";
const CHANNEL_ID = "1650000000";
/** 同じ名前の、もう1つのアカウント */
const OTHER = { id: "1650000001", secret: "e2e-other-secret", token: "e2e-other-token" };
const SECRET = "e2e-channel-secret";
const appUrl = `http://127.0.0.1:${process.env.E2E_PORT ?? 3500}`;

let server: Server;
/** 通知の転送先になる、ほかのサービス役 */
let bot: Server;
let forwarded: Array<{ path?: string; valid: boolean; events: Array<{ type: string }> }> = [];
let endpoint: string | undefined;
/** もう1つのアカウントに登録済みのWebhook URL */
let otherEndpoint = "";
/** LINE側の「Webhookの利用」 */
let webhookOn = true;
let replies: string[] = [];

function deliver(events: unknown[]): Promise<Response> {
  const body = JSON.stringify({ destination: "U", events });
  const signature = createHmac("sha256", SECRET).update(body).digest("base64");
  return fetch(`${appUrl}/webhooks/line/${CUSTOMER}`, { method: "POST", headers: { "X-Line-Signature": signature }, body });
}

test.beforeAll(async () => {
  server = createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", async () => {
      const send = (status: number, body: unknown) => {
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify(body));
      };
      if (req.url === "/oauth2/v3/token") {
        const sent = new URLSearchParams(raw);
        if (sent.get("client_id") === OTHER.id) return send(200, { access_token: OTHER.token, expires_in: 900 });
        const ok = sent.get("client_id") === CHANNEL_ID && sent.get("client_secret") === SECRET;
        return ok ? send(200, { token_type: "Bearer", access_token: TOKEN, expires_in: 900 }) : send(400, { error: "invalid_client" });
      }
      if (req.headers.authorization === `Bearer ${OTHER.token}`) {
        if (req.url?.endsWith("/info")) return send(200, { displayName: "模擬サロン", basicId: "@e2eother" });
        if (req.url?.endsWith("/test")) return send(200, { success: true });
        if (req.method === "PUT") otherEndpoint = JSON.parse(raw).endpoint;
        return send(200, { endpoint: otherEndpoint, active: true });
      }
      if (req.headers.authorization !== `Bearer ${TOKEN}`) return send(401, { message: "Authentication failed" });
      const path = req.url?.replace("/v2/bot", "");
      if (path === "/info") return send(200, { displayName: "模擬サロン", basicId: "@e2esalon" });
      if (path === "/channel/webhook/endpoint" && req.method === "PUT") {
        endpoint = JSON.parse(raw).endpoint;
        return send(200, {});
      }
      if (path === "/channel/webhook/endpoint") return endpoint ? send(200, { endpoint, active: webhookOn }) : send(404, {});
      if (path === "/channel/webhook/test") {
        const result = await deliver([]);
        return send(200, { success: result.status === 200, statusCode: result.status, reason: "" });
      }
      if (path?.startsWith("/profile/")) return send(200, { displayName: "模擬スタッフ" });
      if (path === "/message/reply") {
        replies.push(JSON.parse(raw).messages[0].text);
        return send(200, {});
      }
      return send(404, {});
    });
  });
  await new Promise<void>((resolve) => server.listen(3599, "127.0.0.1", resolve));
  bot = createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => {
      const valid = req.headers["x-line-signature"] === createHmac("sha256", SECRET).update(raw).digest("base64");
      forwarded.push({ path: req.url, valid, events: JSON.parse(raw).events });
      res.writeHead(200).end();
    });
  });
  await new Promise<void>((resolve) => bot.listen(3598, "127.0.0.1", resolve));
});

test.afterAll(async () => {
  await Promise.all([server, bot].map((s) => new Promise((resolve) => s.close(resolve))));
});

test.beforeEach(() => {
  endpoint = undefined;
  otherEndpoint = "https://chatbot.example.net/other";
  webhookOn = true;
  replies = [];
  forwarded = [];
});

async function register(page: Page, customer: string): Promise<void> {
  const out = execFileSync(process.execPath, ["--import", "tsx", "scripts/create-invite.ts", customer], { encoding: "utf8" });
  await page.goto(/\/register#invite=\S+/.exec(out)![0]);
  await page.getByLabel("メールアドレス").fill(`line-e2e-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`);
  await page.getByLabel("パスワード", { exact: true }).fill("hunter2hunter2");
  await page.getByLabel("パスワード（確認）").fill("hunter2hunter2");
  await page.getByRole("button", { name: "アカウントを作成" }).click();
  await expect(page).toHaveURL(/\/connections/);
}

async function fillKeys(page: Page, channelId: string, secret: string): Promise<void> {
  const begin = page.getByRole("button", { name: "始めた・もう始めてある" });
  await expect(begin.or(page.getByLabel("チャネルID"))).toBeVisible();
  if (await begin.isVisible()) await begin.click();
  await page.getByLabel("チャネルID").fill(channelId);
  await page.getByLabel("チャネルシークレット").fill(secret);
  await page.getByRole("button", { name: "つなぐ", exact: true }).click();
}

test("LINEの連携・投稿先・スタッフ登録・解除を画面だけで行える", async ({ page }) => {
  await register(page, CUSTOMER);
  await page.getByRole("link", { name: "チャット設定" }).first().click();
  await page.getByRole("link", { name: "LINEを設定する" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("LINE設定");

  await expect(page.getByText("後から変えられません")).toBeVisible();
  if (process.env.E2E_SHOT_STEP1) await page.screenshot({ path: process.env.E2E_SHOT_STEP1, fullPage: true, animations: "disabled" });
  await fillKeys(page, SECRET, CHANNEL_ID);
  await expect(page.getByText("逆になっています")).toBeVisible();
  await fillKeys(page, CHANNEL_ID, "wrong-secret");
  await expect(page.getByText("チャネルIDかチャネルシークレットが違います")).toBeVisible();
  if (process.env.E2E_SHOT_STEP2) await page.screenshot({ path: process.env.E2E_SHOT_STEP2, fullPage: true, animations: "disabled" });

  endpoint = "https://chatbot.example.net/hook";
  await fillKeys(page, CHANNEL_ID, SECRET);
  await expect(page.getByText("https://chatbot.example.net/hook")).toBeVisible();
  webhookOn = false;
  await page.getByRole("button", { name: "VAIXIOだけにする" }).click();
  await expect(page.getByText("模擬サロン")).toBeVisible();
  await expect(page.getByText("オンになるのを待っています")).toBeVisible();
  if (process.env.E2E_SHOT_STEP3) await page.screenshot({ path: process.env.E2E_SHOT_STEP3, fullPage: true, animations: "disabled" });
  webhookOn = true; // お店がLINE側でオンにすると、画面を触らなくても変わる
  await expect(page.getByText("受信できます")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText("受信できます")).toBeVisible();
  expect(endpoint).toBe(`${appUrl}/webhooks/line/${CUSTOMER}`);

  await expect(page.getByText("@e2esalon")).toBeVisible();
  await expect(page.getByText(CHANNEL_ID)).toBeVisible();
  await expect(page.getByText(TOKEN)).toHaveCount(0);
  await expect(page.getByText(`••••${SECRET.slice(-4)}`)).toBeVisible();
  await expect(page.getByText("自動で発行しています")).toBeVisible();
  await page.getByRole("button", { name: "キーの全体を表示" }).click();
  await page.getByLabel("VAIXIOのログインパスワード").fill("wrong-password");
  await page.getByRole("button", { name: "表示する" }).click();
  await expect(page.getByText("パスワードが正しくありません")).toBeVisible();
  await page.getByLabel("VAIXIOのログインパスワード").fill("hunter2hunter2");
  await page.getByRole("button", { name: "表示する" }).click();
  await expect(page.getByText(SECRET)).toBeVisible();
  if (process.env.E2E_SHOT_KEYS) await page.screenshot({ path: process.env.E2E_SHOT_KEYS, fullPage: true, animations: "disabled" });
  await page.getByRole("button", { name: "キーを隠す" }).click();
  await expect(page.getByText(SECRET)).toHaveCount(0);

  await page.getByRole("button", { name: "キーを変更" }).click();
  await fillKeys(page, OTHER.id, OTHER.secret);
  await expect(page.getByText("今つながっているのは「模擬サロン」（@e2esalon）、貼り付けた値は「模擬サロン」（@e2eother）のものです。")).toBeVisible();
  if (process.env.E2E_SHOT_SWITCH) {
    const size = page.viewportSize()!;
    await page.setViewportSize({ width: 375, height: 812 });
    await page.screenshot({ path: process.env.E2E_SHOT_SWITCH, fullPage: true, animations: "disabled" });
    await page.setViewportSize(size);
  }
  await page.getByRole("button", { name: "切り替えない" }).click();
  await expect(page.getByText("今と違うLINE公式アカウントです")).toHaveCount(0);
  await page.getByRole("button", { name: "キャンセル" }).click();
  await expect(page.getByText("@e2esalon")).toBeVisible();

  // 切り替える: 続けてWebhookの確認が出ても、切り替えの答えは引き継ぐ
  await page.getByRole("button", { name: "キーを変更" }).click();
  await fillKeys(page, OTHER.id, OTHER.secret);
  await page.getByRole("button", { name: "このアカウントに切り替える" }).click();
  await expect(page.getByText("https://chatbot.example.net/other")).toBeVisible();
  await page.getByRole("button", { name: "VAIXIOだけにする" }).click();
  await expect(page.getByText("@e2eother")).toBeVisible();
  expect(otherEndpoint).toBe(`${appUrl}/webhooks/line/${CUSTOMER}`);
  await page.getByRole("button", { name: "キーを変更" }).click();
  await fillKeys(page, CHANNEL_ID, SECRET);
  await page.getByRole("button", { name: "このアカウントに切り替える" }).click();
  await expect(page.getByText("@e2esalon")).toBeVisible();

  await page.getByLabel("Instagram").check();
  await page.getByRole("button", { name: "投稿先を保存" }).click();
  await expect(page.getByText("保存しました")).toBeVisible();

  await page.getByRole("button", { name: "登録コードを発行" }).click();
  const text = await page.getByLabel("登録メッセージ").innerText();
  await deliver([{ type: "message", replyToken: "rt", source: { type: "user", userId: "Ue2e" }, message: { id: "1", type: "text", text } }]);
  await expect.poll(() => replies).toEqual(["登録しました。このトークに写真を送ると投稿できます。"]);
  // 表示名は返信の後に取得するので、名前が入るまで更新し直す
  await expect(async () => {
    await page.getByRole("button", { name: "一覧を更新" }).click();
    await expect(page.getByRole("list", { name: "登録済みのスタッフ" })).toContainText("模擬スタッフ", { timeout: 1000 });
  }).toPass({ timeout: 10_000 });

  await page.reload();
  await expect(page.getByLabel("Instagram")).toBeChecked();
  if (process.env.E2E_SHOT) await page.screenshot({ path: process.env.E2E_SHOT, fullPage: true });
  await page.getByRole("button", { name: "模擬スタッフを外す" }).click();
  await page.getByRole("button", { name: "外す", exact: true }).click();
  await expect(page.getByText("まだ登録されていません")).toBeVisible();

  await page.getByRole("button", { name: "連携を解除" }).click();
  await page.getByRole("button", { name: "解除する" }).click();
  await expect(page.getByText("未連携")).toBeVisible();
  expect((await deliver([])).status).toBe(404);
});

test("今のWebhookを残したまま切り替え、複数のサービスへ通知を転送できる", async ({ page }) => {
  await register(page, CUSTOMER);
  await page.goto("/line");
  endpoint = "http://127.0.0.1:3598/chatbot";
  await fillKeys(page, CHANNEL_ID, SECRET);
  await page.getByRole("button", { name: "今のサービスにも転送する" }).click();
  const list = page.getByRole("list", { name: "転送先" });
  await expect(list).toContainText("http://127.0.0.1:3598/chatbot");
  expect(endpoint).toBe(`${appUrl}/webhooks/line/${CUSTOMER}`);

  await page.getByRole("button", { name: "転送先を追加" }).click();
  await page.getByLabel("名前").fill("予約システム");
  await page.getByRole("textbox", { name: "Webhook URL" }).fill("https://192.168.0.1/hook");
  await page.getByLabel("メッセージ").uncheck();
  await page.getByRole("button", { name: "追加する" }).click();
  await expect(page.getByText("このURLには転送できません")).toBeVisible();
  await page.getByRole("textbox", { name: "Webhook URL" }).fill("http://127.0.0.1:3598/booking");
  await page.getByRole("button", { name: "追加する" }).click();
  await expect(list).toContainText("予約システム");
  await page.getByRole("button", { name: "予約システムの接続を確認" }).click();
  await expect(list).toContainText("届きました");
  expect(forwarded).toEqual([{ path: "/booking", valid: true, events: [] }]);

  forwarded = [];
  const source = { type: "user", userId: "Uguest" };
  await deliver([{ type: "message", source, message: { id: "1", type: "text", text: "こんにちは" } }, { type: "follow", source }]);
  await expect.poll(() => forwarded.length).toBe(2);
  expect(forwarded.every((f) => f.valid)).toBe(true);
  expect(forwarded.find((f) => f.path === "/chatbot")!.events).toHaveLength(2);
  expect(forwarded.find((f) => f.path === "/booking")!.events.map((e) => e.type)).toEqual(["follow"]);
  if (process.env.E2E_SHOT_FORWARD) {
    await page.reload();
    await expect(list).toBeVisible();
    await page.screenshot({ path: process.env.E2E_SHOT_FORWARD, fullPage: true, animations: "disabled" });
  }

  await page.getByRole("button", { name: "予約システムを削除" }).click();
  await page.getByRole("button", { name: "削除する" }).click();
  await expect(list).not.toContainText("予約システム");
  await page.getByRole("button", { name: "連携を解除" }).click();
  await expect(page.getByText("ほかのサービスへの転送も止まります")).toBeVisible();
  await page.getByRole("button", { name: "解除する" }).click();
  await expect(page.getByText("未連携")).toBeVisible();
});

test("口コミのお知らせは、Googleの店舗を選ぶまでオンにできず、選べばオン・オフできる", async ({ page }) => {
  await register(page, CUSTOMER);
  await page.goto("/line");
  await fillKeys(page, CHANNEL_ID, SECRET);
  await expect(page.getByRole("heading", { name: "5. 口コミの返信" })).toBeVisible();
  const start = page.getByRole("button", { name: "お知らせを受け取る" });
  await expect(start).toBeDisabled();
  await expect(page.getByText("先に「2. 投稿先」で")).toBeVisible();

  // Googleには接続しないので、店舗の一覧だけ差し替える
  await page.route("**/dashboard-api/line/locations", (route) =>
    route.fulfill({ json: { locations: [{ accountId: "1", locationId: "2", name: "模擬サロン本店" }] } }),
  );
  await page.getByLabel("Googleビジネスプロフィール").check();
  await expect(page.getByLabel("Googleの店舗")).toHaveValue("1/2");
  await page.getByRole("button", { name: "投稿先を保存" }).click();
  await start.click();
  const stop = page.getByRole("button", { name: "お知らせを止める" });
  await expect(stop).toBeVisible();
  if (process.env.E2E_SHOT_REVIEWS) await page.screenshot({ path: process.env.E2E_SHOT_REVIEWS, fullPage: true, animations: "disabled" });
  await page.reload();
  await stop.click();
  await expect(start).toBeEnabled();

  await page.getByRole("button", { name: "連携を解除" }).click();
  await page.getByRole("button", { name: "解除する" }).click();
  await expect(page.getByText("未連携")).toBeVisible();
});

test("LINEが契約に含まれない顧客にはメニューを出さない", async ({ page }) => {
  await register(page, "admin");
  await expect(page.getByRole("link", { name: "実行履歴" }).first()).toBeVisible();
  await expect(page.getByRole("link", { name: "チャット設定" })).toHaveCount(0);
  await page.goto("/line");
  await expect(page.getByText("LINEからの投稿がまだ有効になっていません")).toBeVisible();
});
