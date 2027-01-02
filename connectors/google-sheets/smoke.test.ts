import { describe, expect, it } from "vitest";
import adapter from "./adapter.js";

/** §7 Smoke: 実API疎通。`npm run smoke -- google-sheets`。Googleの説明書にある公開の見本を読む。 */
const runSmoke = process.env.RUN_SMOKE === "1" ? describe : describe.skip;
const ctx = { traceId: "tr_smoke", customer: "smoke", dryRun: false };

runSmoke("google-sheets adapter (smoke)", () => {
  it("reads a public sheet", async () => {
    const url = "https://docs.google.com/spreadsheets/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms/edit#gid=0";
    const result = await adapter.invoke("google_sheets.sheet.read", { url }, ctx);
    expect(result).toMatchObject({ ok: true });
    expect((result as { data: { rows: string[][] } }).data.rows[0][0]).toBe("Student Name");
  });
});
