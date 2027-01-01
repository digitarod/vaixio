import { execFileSync } from "node:child_process";
import { expect, test } from "@playwright/test";

/** API設定（specs/api-settings.md）。発行したトークンで、本物のREST/MCPを呼び出す。 */
const CUSTOMER = "sample-salon";

test("トークンを発行して外部から呼び出し、停止すると使えなくなる", async ({ page, request }) => {
  const out = execFileSync(process.execPath, ["--import", "tsx", "scripts/create-invite.ts", CUSTOMER], { encoding: "utf8" });
  await page.goto(/\/register#invite=\S+/.exec(out)![0]);
  await page.getByLabel("メールアドレス").fill(`api-e2e-${Date.now()}@example.com`);
  await page.getByLabel("パスワード", { exact: true }).fill("hunter2hunter2");
  await page.getByLabel("パスワード（確認）").fill("hunter2hunter2");
  await page.getByRole("button", { name: "アカウントを作成" }).click();
  await expect(page).toHaveURL(/\/connections/);

  await page.getByRole("link", { name: "API設定" }).first().click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("API設定");
  await expect(page.getByRole("main").getByText(CUSTOMER, { exact: true })).toBeVisible();

  const name = `GAS用 ${Date.now()}`;
  await page.getByLabel("トークンの名前").fill(name);
  await page.getByRole("button", { name: "発行する" }).click();
  await expect(page.getByText("表示できるのは今だけです")).toBeVisible();
  const token = (await page.getByText(/^vaixio_[\w-]{43}$/).innerText()).trim();
  const headers = { Authorization: `Bearer ${token}` };
  const tools = await request.get(`/v1/customers/${CUSTOMER}/tools`, { headers });
  expect(tools.status()).toBe(200);
  expect((await tools.json()).tools.length).toBeGreaterThan(0);
  expect((await request.get("/v1/customers/admin/tools", { headers })).status()).toBe(401);
  const mcp = await request.post(`/mcp/${CUSTOMER}`, {
    headers: { ...headers, Accept: "application/json, text/event-stream" },
    data: { jsonrpc: "2.0", id: 1, method: "tools/list" },
  });
  expect(mcp.status()).toBe(200);
  if (process.env.E2E_SHOT_API) await page.screenshot({ path: process.env.E2E_SHOT_API, fullPage: true, animations: "disabled" });

  await page.reload();
  await expect(page.getByText(token)).toHaveCount(0);
  const row = page.getByRole("list", { name: "発行したトークン" }).getByRole("listitem").filter({ hasText: name });
  await expect(row).toContainText("最後に使った日時");
  await row.getByRole("button", { name: `${name}を停止` }).click();
  await row.getByRole("button", { name: "停止する" }).click();
  await expect(page.getByText(name)).toHaveCount(0);
  expect((await request.get(`/v1/customers/${CUSTOMER}/tools`, { headers })).status()).toBe(401);
});
