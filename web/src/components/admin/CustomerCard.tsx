import { type ReactNode, useState } from "react";
import { type AdminCustomer, cancelInvite, createInvite, describeAdminError, inviteUrl, setCustomerSuspended, updateCustomer } from "../../api/admin";
import { formatDateTimeJa } from "../../lib/format";
import { Alert } from "../ui/Alert";
import { Badge } from "../ui/Badge";
import { Button } from "../ui/Button";
import { Card } from "../ui/Card";
import { CustomerForm } from "./CustomerForm";
import { featureLabel } from "./features";
import { InviteLinkBox } from "./InviteLinkBox";

interface CustomerCardProps {
  customer: AdminCustomer;
  onReload: () => Promise<void>;
}

/** お店1件の状況と操作（specs/admin-console.md）。 */
export function CustomerCard({ customer, onReload }: CustomerCardProps) {
  const [mode, setMode] = useState<"view" | "edit" | "confirm-suspend">("view");
  const [invite, setInvite] = useState<{ url: string; expiresAt: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const editable = customer.managedBy === "dashboard";
  const connected = [...customer.connections.map(featureLabel), ...(customer.lineConnected ? ["LINE"] : [])];

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
      await onReload();
    } catch (err) {
      setError(describeAdminError(err));
    } finally {
      setBusy(false);
    }
  }

  async function issueInvite() {
    const { token, expiresAt } = await createInvite(customer.id);
    setInvite({ url: inviteUrl(token), expiresAt });
  }

  async function suspend() {
    await setCustomerSuspended(customer.id, true);
    setInvite(null);
    setMode("view");
  }

  return (
    <Card>
      <article aria-label={customer.name}>
        <div className="flex flex-wrap items-center gap-2.5">
          <h2 className="break-all text-base font-semibold text-[#28232e]">{customer.name}</h2>
          {customer.suspended ? <Badge tone="red">停止中</Badge> : customer.users.length > 0 ? <Badge tone="green">利用中</Badge> : <Badge tone="amber">未登録</Badge>}
          {!editable && <Badge>設定ファイルで管理</Badge>}
        </div>
        <p className="mt-1 font-mono text-xs text-[#9a949f]">{customer.slug}</p>

        {mode === "edit" ? (
          <div className="mt-5">
            <CustomerForm
              initial={{ name: customer.name, features: customer.features }}
              submitLabel="変更を保存"
              onCancel={() => setMode("view")}
              onSubmit={async (input) => {
                await updateCustomer(customer.id, input);
                await onReload();
                setMode("view");
              }}
            />
          </div>
        ) : (
          <>
            <dl className="mt-4 grid gap-x-6 gap-y-3 text-sm sm:grid-cols-[7rem_minmax(0,1fr)]">
              {editable && <Row label="使う機能">{customer.features.map(featureLabel).join("、")}</Row>}
              <Row label="連携済み">{connected.length > 0 ? connected.join("、") : "まだありません"}</Row>
              {Boolean(customer.answersThisMonth) && <Row label="AIの自動応答">今月 {customer.answersThisMonth!.toLocaleString("ja-JP")}回</Row>}
              <Row label="登録した人">
                {customer.users.length === 0
                  ? "まだいません"
                  : customer.users.map((user) => (
                      <span key={user.email} className="block break-all">
                        {user.email}
                        <span className="ml-2 text-xs text-[#9a949f]">{user.lastLoginAt ? `最終ログイン ${formatDateTimeJa(user.lastLoginAt)}` : "登録後のログインなし"}</span>
                      </span>
                    ))}
              </Row>
              {customer.invites.length > 0 && (
                <Row label="未使用の招待">
                  {customer.invites.map((item) => (
                    <span key={item.id} className="flex flex-wrap items-center gap-2">
                      {formatDateTimeJa(item.expiresAt)}まで
                      <Button
                        variant="ghost"
                        className="px-2 py-1 text-xs"
                        disabled={busy}
                        onClick={() =>
                          void run(async () => {
                            await cancelInvite(item.id);
                            setInvite(null);
                          })
                        }
                      >
                        取り消す
                      </Button>
                    </span>
                  ))}
                </Row>
              )}
            </dl>

            {invite && <div className="mt-5"><InviteLinkBox {...invite} /></div>}
            {error && <div className="mt-4"><Alert variant="error">{error}</Alert></div>}

            {mode === "confirm-suspend" ? (
              <div className="mt-5 rounded-xl border border-red-200/80 bg-red-50/60 px-4 py-4 text-sm leading-6 text-red-800">
                <p>{customer.name}の利用を停止しますか？ログイン・投稿・予約投稿・LINEの受付がすぐに止まり、未使用の招待は無効になります。データは残り、あとで再開できます。</p>
                <div className="mt-3 flex flex-wrap gap-3">
                  <Button isLoading={busy} onClick={() => void run(suspend)}>停止する</Button>
                  <Button variant="secondary" disabled={busy} onClick={() => setMode("view")}>やめる</Button>
                </div>
              </div>
            ) : (
              <div className="mt-5 flex flex-wrap gap-3">
                {customer.suspended ? (
                  <Button isLoading={busy} onClick={() => void run(() => setCustomerSuspended(customer.id, false))}>利用を再開</Button>
                ) : (
                  <Button isLoading={busy} onClick={() => void run(issueInvite)}>招待リンクを発行</Button>
                )}
                {editable && <Button variant="secondary" disabled={busy} onClick={() => setMode("edit")}>店名・機能を変更</Button>}
                {editable && !customer.suspended && !customer.own && (
                  <Button variant="ghost" disabled={busy} onClick={() => setMode("confirm-suspend")}>利用を停止</Button>
                )}
              </div>
            )}
          </>
        )}
      </article>
    </Card>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-[#8a8490]">{label}</dt>
      <dd className="min-w-0 text-[#3f3a46]">{children}</dd>
    </>
  );
}
