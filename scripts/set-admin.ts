import { closeDb } from "../core/db/client.js";
import { setDashboardUserAdmin } from "../core/db/repositories/dashboard-users.js";

/**
 * ダッシュボードの管理者を付け外しする（specs/admin-console.md §1）。画面・APIからは変更できない。
 * 使い方: npm run admin:grant -- <メールアドレス> / npm run admin:revoke -- <メールアドレス>
 */
async function main(): Promise<void> {
  const [mode, email] = process.argv.slice(2);
  if ((mode !== "grant" && mode !== "revoke") || !email) {
    throw new Error("usage: npm run admin:grant -- <メールアドレス> / npm run admin:revoke -- <メールアドレス>");
  }
  if (!(await setDashboardUserAdmin(email, mode === "grant"))) {
    throw new Error("このメールアドレスのアカウントがありません。先にダッシュボードへ登録してください");
  }
  process.stdout.write(mode === "grant" ? "管理者にしました。画面を再読み込みすると「管理者」メニューが出ます\n" : "管理者を外しました\n");
}

main()
  .catch((err) => {
    process.stderr.write(`set-admin failed: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exitCode = 1;
  })
  .finally(closeDb);
