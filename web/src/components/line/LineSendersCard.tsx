import { useState } from "react";
import { describeLineError, issueSenderCode, type LineOverview, removeSender } from "../../api/line";
import { formatDateJa, formatDateTimeJa } from "../../lib/format";
import { Alert } from "../ui/Alert";
import { Button } from "../ui/Button";
import { Card } from "../ui/Card";

/** 写真を送れるスタッフの登録・一覧・取り外し（specs/dashboard-line-settings.md §4）。 */
export function LineSendersCard({ line, onReload }: { line: LineOverview; onReload: () => Promise<void> }) {
  const [code, setCode] = useState<{ code: string; expiresAt: string } | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(describeLineError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <h2 className="text-base font-semibold text-[#28232e]">3. 写真を送れるスタッフ</h2>
      <p className="mt-2 text-sm leading-6 text-[#7c7683]">登録したスタッフがお店のLINEに送った写真だけを投稿します。ほかのお客様のメッセージには反応しません。</p>

      {line.senders.length === 0 ? (
        <p className="mt-4 text-sm text-[#5c5663]">まだ登録されていません。</p>
      ) : (
        <ul className="mt-4 divide-y divide-[#efecf2] rounded-xl border border-[#e6e3ea]" aria-label="登録済みのスタッフ">
          {line.senders.map((sender) => {
            const name = sender.name ?? "名前を取得できないスタッフ";
            return (
              <li key={sender.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                <span className="min-w-0 flex-1 break-all text-sm text-[#211d27]">
                  {name}
                  <span className="ml-2 text-xs text-[#9a949f]">{formatDateJa(sender.createdAt)}に登録</span>
                </span>
                {removing === sender.id ? (
                  <>
                    <Button
                      isLoading={busy}
                      onClick={() =>
                        void run(async () => {
                          await removeSender(sender.id);
                          setRemoving(null);
                          await onReload();
                        })
                      }
                    >
                      外す
                    </Button>
                    <Button variant="secondary" disabled={busy} onClick={() => setRemoving(null)}>やめる</Button>
                  </>
                ) : (
                  <Button variant="ghost" aria-label={`${name}を外す`} onClick={() => setRemoving(sender.id)}>外す</Button>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {code && (
        <div className="mt-5 rounded-xl border border-brand-200 bg-brand-50/60 px-4 py-4 text-sm leading-7 text-[#3f3a46]">
          <p>スタッフのスマホで、お店のLINEに次の文字を送ってください。</p>
          <p className="my-2 select-all font-mono text-xl font-semibold tracking-wider text-[#211d27]" aria-label="登録メッセージ">登録 {code.code}</p>
          <p className="text-xs text-[#7c7683]">{formatDateTimeJa(code.expiresAt)}まで有効・1人だけ使えます。「登録しました」と返信が来たら完了です。</p>
        </div>
      )}
      {error && <div className="mt-4"><Alert variant="error">{error}</Alert></div>}

      <div className="mt-5 flex flex-wrap gap-3">
        <Button variant={code ? "secondary" : "primary"} isLoading={busy} onClick={() => void run(async () => setCode(await issueSenderCode()))}>
          {code ? "コードを発行し直す" : "登録コードを発行"}
        </Button>
        {code && (
          <Button
            isLoading={busy}
            onClick={() =>
              void run(async () => {
                await onReload();
              })
            }
          >
            一覧を更新
          </Button>
        )}
      </div>
    </Card>
  );
}
