import { useState } from "react";
import {
  addDestination,
  describeForwardResult,
  describeLineError,
  type LineDestination,
  type LineDestinationInput,
  type LineOverview,
  removeDestination,
  testDestination,
  updateDestination,
} from "../../api/line";
import { formatDateTimeJa } from "../../lib/format";
import { Alert } from "../ui/Alert";
import { Badge } from "../ui/Badge";
import { Button } from "../ui/Button";
import { Card } from "../ui/Card";
import { LineDestinationForm } from "./LineDestinationForm";

const MAX_DESTINATIONS = 5;

interface Props {
  line: LineOverview;
  onChange: (next: LineOverview) => void;
  onReload: () => Promise<void>;
}

/** LINEの通知を転送するサービスの一覧（specs/line-webhook-forwarding.md）。 */
export function LineDestinationsCard({ line, onChange, onReload }: Props) {
  /** "new" は追加、それ以外は変更中・削除確認中の転送先のid */
  const [editing, setEditing] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  async function run(key: string, action: () => Promise<void>) {
    setBusy(key);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(describeLineError(err));
    } finally {
      setBusy(null);
    }
  }

  const save = (id: string | null, input: LineDestinationInput) =>
    run("form", async () => {
      onChange(id ? await updateDestination(id, input) : await addDestination(input));
      setEditing(null);
    });

  function openForm(id: string | null) {
    setError(null);
    setRemoving(null);
    setEditing(id);
  }

  const form = (current?: LineDestination) => (
    <LineDestinationForm
      initial={current}
      busy={busy === "form"}
      error={error}
      onSubmit={(input) => void save(current?.id ?? null, input)}
      onCancel={() => openForm(null)}
    />
  );

  return (
    <Card>
      <h2 className="text-base font-semibold text-[#28232e]">4. ほかのサービスへの転送</h2>
      <p className="mt-2 text-sm leading-6 text-[#7c7683]">
        LINEに登録できるWebhook URLは1つだけです。チャットボットや予約システムも使う場合は、ここに追加すると、VAIXIOがLINEから受け取った通知を転送します（{MAX_DESTINATIONS}件まで）。
      </p>

      {line.destinations.length > 0 && (
        <ul className="mt-4 divide-y divide-[#efecf2] rounded-xl border border-[#e6e3ea]" aria-label="転送先">
          {line.destinations.map((d) => (
            <li key={d.id} className="px-4 py-4">
              {editing === d.id ? (
                form(d)
              ) : (
                <>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="break-all text-sm font-medium text-[#211d27]">{d.name}</span>
                    <StatusBadge destination={d} />
                  </div>
                  <p className="mt-1 break-all text-xs text-[#7c7683]">{d.url}</p>
                  {d.last && (
                    <p className="mt-1 text-xs text-[#7c7683]">
                      {formatDateTimeJa(d.last.at)}: {describeForwardResult(d.last)}
                    </p>
                  )}
                  <div className="mt-3 flex flex-wrap gap-2">
                    {removing === d.id ? (
                      <>
                        <Button
                          isLoading={busy === d.id}
                          onClick={() =>
                            void run(d.id, async () => {
                              await removeDestination(d.id);
                              setRemoving(null);
                              await onReload();
                            })
                          }
                        >
                          削除する
                        </Button>
                        <Button variant="secondary" disabled={busy !== null} onClick={() => setRemoving(null)}>やめる</Button>
                      </>
                    ) : (
                      <>
                        <Button
                          variant="secondary"
                          aria-label={`${d.name}の接続を確認`}
                          isLoading={busy === d.id}
                          onClick={() =>
                            void run(d.id, async () => {
                              await testDestination(d.id);
                              await onReload();
                            })
                          }
                        >
                          接続を確認
                        </Button>
                        <Button variant="secondary" aria-label={`${d.name}を変更`} onClick={() => openForm(d.id)}>変更</Button>
                        <Button variant="ghost" aria-label={`${d.name}を削除`} onClick={() => setRemoving(d.id)}>削除</Button>
                      </>
                    )}
                  </div>
                </>
              )}
            </li>
          ))}
        </ul>
      )}

      {editing === "new" ? (
        <div className="mt-5">{form()}</div>
      ) : (
        <>
          {error && editing === null && <div className="mt-4"><Alert variant="error">{error}</Alert></div>}
          {line.destinations.length < MAX_DESTINATIONS && (
            <div className="mt-5"><Button variant="secondary" onClick={() => openForm("new")}>転送先を追加</Button></div>
          )}
        </>
      )}
    </Card>
  );
}

function StatusBadge({ destination }: { destination: LineDestination }) {
  if (!destination.enabled) return <Badge>停止中</Badge>;
  if (!destination.last) return <Badge>まだ送っていません</Badge>;
  return destination.last.ok ? <Badge tone="green">届いています</Badge> : <Badge tone="red">届いていません</Badge>;
}
