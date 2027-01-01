import { type FormEvent, useState } from "react";
import { type ApiSettings, type ApiToken, createApiToken, describeApiSettingsError, revokeApiToken } from "../../api/api-settings";
import { formatDateJa, formatDateTimeJa } from "../../lib/format";
import { Alert } from "../ui/Alert";
import { Button } from "../ui/Button";
import { Card } from "../ui/Card";
import { CopyRow } from "../ui/CopyRow";
import { Field } from "../ui/Field";

/** トークンの発行・一覧・停止（specs/api-settings.md §1）。 */
export function ApiTokensCard({ settings, onReload }: { settings: ApiSettings; onReload: () => Promise<void> }) {
  const [name, setName] = useState("");
  const [issued, setIssued] = useState<{ id: string; name: string; token: string } | null>(null);
  const [revoking, setRevoking] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
      await onReload();
    } catch (err) {
      setError(describeApiSettingsError(err));
    } finally {
      setBusy(false);
    }
  }

  function issue(e: FormEvent) {
    e.preventDefault();
    void run(async () => {
      const { token, item } = await createApiToken(name);
      setIssued({ id: item.id, name: item.name, token });
      setName("");
    });
  }

  function revoke(id: string) {
    void run(async () => {
      await revokeApiToken(id);
      setRevoking(null);
      if (issued?.id === id) setIssued(null);
    });
  }

  const full = settings.tokens.length >= settings.limit;

  return (
    <Card>
      <h2 className="text-base font-semibold text-[#28232e]">2. トークン</h2>
      <p className="mt-2 text-sm leading-6 text-[#7c7683]">
        VAIXIOを呼び出すための合言葉です。使う場所ごとに分けて発行すると、漏れた時にその1つだけを止められます。
      </p>

      {issued && (
        <div className="mt-4 rounded-xl border border-brand-200 bg-brand-50/60 px-4 py-4">
          <p className="mb-3 text-sm leading-6 text-[#3f3a46]">
            「{issued.name}」を発行しました。<strong>表示できるのは今だけです。</strong>コピーして、使う場所に貼り付けてください。
          </p>
          <dl>
            <CopyRow label="発行したトークン" value={issued.token} />
          </dl>
          <div className="mt-3">
            <Button variant="secondary" onClick={() => setIssued(null)}>コピーしたので閉じる</Button>
          </div>
        </div>
      )}

      {settings.managedToken && (
        <p className="mt-4 rounded-xl bg-[#f6f5f8] px-4 py-3 text-sm leading-6 text-[#5c5663]">
          このほかに、担当者が設定したトークンがあります。停止や変更は担当者にご連絡ください。
        </p>
      )}

      {settings.tokens.length > 0 ? (
        <ul className="mt-4 divide-y divide-[#efecf2] rounded-xl border border-[#e6e3ea]" aria-label="発行したトークン">
          {settings.tokens.map((t) => (
            <li key={t.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-4">
              <TokenSummary token={t} />
              {revoking === t.id ? (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs text-[#5c5663]">使っている場所から呼び出せなくなります。</span>
                  <Button isLoading={busy} onClick={() => revoke(t.id)}>停止する</Button>
                  <Button variant="secondary" disabled={busy} onClick={() => setRevoking(null)}>やめる</Button>
                </div>
              ) : (
                <Button variant="ghost" disabled={busy} aria-label={`${t.name}を停止`} onClick={() => setRevoking(t.id)}>停止</Button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-4 text-sm text-[#5c5663]">まだ発行していません。</p>
      )}

      {error && <div className="mt-4"><Alert variant="error">{error}</Alert></div>}

      {full ? (
        <p className="mt-5 text-sm text-[#7c7683]">発行できるのは{settings.limit}件までです。使っていないものを停止してください。</p>
      ) : (
        <form onSubmit={issue} className="mt-5 flex flex-col gap-3 sm:flex-row sm:items-end">
          <div className="grow">
            <Field label="トークンの名前" required maxLength={50} placeholder="例: GAS用" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <Button type="submit" isLoading={busy && revoking === null} disabled={name.trim() === ""}>発行する</Button>
        </form>
      )}
    </Card>
  );
}

function TokenSummary({ token }: { token: ApiToken }) {
  return (
    <div className="min-w-0">
      <p className="break-all text-sm font-medium text-[#211d27]">
        {token.name} <span className="ml-1 font-mono text-xs font-normal text-[#7c7683]">••••{token.hint}</span>
      </p>
      <p className="mt-1 text-xs text-[#7c7683]">
        {formatDateJa(token.createdAt)}に発行・{token.lastUsedAt ? `最後に使った日時 ${formatDateTimeJa(token.lastUsedAt)}` : "まだ使われていません"}
      </p>
    </div>
  );
}
