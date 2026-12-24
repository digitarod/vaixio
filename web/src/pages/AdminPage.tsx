import { useCallback, useEffect, useState } from "react";
import { type AdminCustomer, createCustomer, describeAdminError, fetchAdminCustomers } from "../api/admin";
import { CustomerCard } from "../components/admin/CustomerCard";
import { CustomerForm } from "../components/admin/CustomerForm";
import { PageHeader } from "../components/layout/PageHeader";
import { Alert } from "../components/ui/Alert";
import { Button } from "../components/ui/Button";
import { Card } from "../components/ui/Card";
import { Spinner } from "../components/ui/Spinner";

/** お店の追加・招待・利用停止。仕様: specs/admin-console.md */
export function AdminPage() {
  const [customers, setCustomers] = useState<AdminCustomer[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);

  const reload = useCallback(async () => setCustomers(await fetchAdminCustomers()), []);

  useEffect(() => {
    let cancelled = false;
    fetchAdminCustomers()
      .then((next) => {
        if (!cancelled) setCustomers(next);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(describeAdminError(err));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // 画面で追加したお店を、新しい順に先に出す
  const sorted = customers && [
    ...customers.filter((c) => c.managedBy === "dashboard").reverse(),
    ...customers.filter((c) => c.managedBy === "config"),
  ];

  return (
    <section className="console-enter">
      <PageHeader eyebrow="ADMIN" title="お店の管理" description="お店を追加して、使う機能を選び、担当者に招待リンクを渡します。" />
      {error ? (
        <Alert variant="error">{error}</Alert>
      ) : sorted === null ? (
        <Spinner label="お店の一覧を読み込んでいます..." />
      ) : (
        <div className="flex max-w-3xl flex-col gap-6">
          {adding ? (
            <Card>
              <h2 className="mb-5 text-base font-semibold text-[#28232e]">お店を追加</h2>
              <CustomerForm
                submitLabel="追加する"
                onCancel={() => setAdding(false)}
                onSubmit={async (input) => {
                  await createCustomer(input);
                  await reload();
                  setAdding(false);
                }}
              />
            </Card>
          ) : (
            <div><Button onClick={() => setAdding(true)}>お店を追加</Button></div>
          )}
          {sorted.map((customer) => (
            <CustomerCard key={customer.id} customer={customer} onReload={reload} />
          ))}
        </div>
      )}
    </section>
  );
}
