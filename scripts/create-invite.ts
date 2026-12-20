import { closeDb } from "../core/db/client.js";
import { findCustomerBySlug } from "../core/db/repositories/customers.js";
import { createDashboardInvite } from "../core/db/repositories/dashboard-invites.js";

/**
 * ダッシュボード登録用の招待リンクを発行する（specs/customer-access.md §1）。
 * 使い方: npm run invite:create -- <顧客ID>
 * リンクはここで一度だけ表示する。DBにはハッシュしか残らないので、失くしたら発行し直す。
 */
async function main(): Promise<void> {
  const slug = process.argv[2];
  if (!slug) throw new Error("usage: npm run invite:create -- <顧客ID>");

  const customer = await findCustomerBySlug(slug);
  if (!customer) {
    throw new Error(`顧客 ${slug} がDBにありません。customers/${slug}/config.yaml を配置してサーバーを起動してください`);
  }

  const { token, expiresAt } = await createDashboardInvite(customer.id);
  const base = process.env.VAIXIO_PUBLIC_BASE_URL?.replace(/\/+$/, "") ?? "";
  process.stdout.write(
    `${customer.displayName ?? slug} の招待リンク（1回限り・${expiresAt.toISOString()} まで）:\n${base}/register#invite=${token}\n`,
  );
}

main()
  .catch((err) => {
    process.stderr.write(`invite:create failed: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exitCode = 1;
  })
  .finally(closeDb);
