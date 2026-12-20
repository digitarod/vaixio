import { randomInt } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

/**
 * 新しい顧客の設定ファイルを作る（specs/customer-access.md §3）。
 * 使い方: npm run new-customer -- "<店名>"
 * 顧客IDはURLに出るため、店名と無関係なランダム値にする。
 */
// 紛らわしい 0 1 i l o u を除く
const ALPHABET = "abcdefghjkmnpqrstvwxyz23456789";

export function generateCustomerId(): string {
  return `c-${Array.from({ length: 8 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("")}`;
}

export function renderCustomerConfig(id: string, displayName: string): string {
  return `customer: ${id}
# 画面に出す店名。いつでも変更できる（顧客IDは変えない）。
display_name: ${JSON.stringify(displayName)}
mcp_path: /mcp/${id}
# 使わせるツールだけを書く（docs/tool-catalog.md、書き方の例は customers/sample-salon/config.yaml）
allowed_tools: []
credentials: {}
confirm_policy:
  destructive: dry_run_first
audit: true
`;
}

async function main(): Promise<void> {
  const displayName = process.argv[2]?.trim();
  if (!displayName) throw new Error('usage: npm run new-customer -- "<店名>"');

  const id = generateCustomerId();
  const dir = join(process.cwd(), "customers", id);
  await mkdir(dir); // 既に存在すれば失敗する（上書きしない）
  await writeFile(join(dir, "config.yaml"), renderCustomerConfig(id, displayName), "utf8");
  process.stdout.write(
    `customers/${id}/config.yaml を作成しました（${displayName}）。\n` +
      `次の手順: allowed_tools を設定 → デプロイ → npm run invite:create -- ${id}\n`,
  );
}

if (process.argv[1]?.replaceAll("\\", "/").endsWith("tools/scaffold/new-customer.ts")) {
  main().catch((err) => {
    process.stderr.write(`new-customer failed: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  });
}
