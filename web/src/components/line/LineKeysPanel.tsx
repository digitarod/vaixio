import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { describeLineError, fetchLineKeys, type LineKeys, type LineKeysInfo, revealLineKeys } from "../../api/line";
import { Alert } from "../ui/Alert";
import { Button } from "../ui/Button";
import { CopyRow } from "../ui/CopyRow";
import { Field } from "../ui/Field";

const HIDE_AFTER_MS = 60_000;
const masked = (hint: string) => `••••••••${hint}`;

/** 登録したIDとキーの確認（specs/dashboard-line-settings.md §7）。 */
export function LineKeysPanel({ webhookUrl }: { webhookUrl: string }) {
  const [info, setInfo] = useState<LineKeysInfo | null>(null);
  const [keys, setKeys] = useState<LineKeys | null>(null);
  const [asking, setAsking] = useState(false);
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetchLineKeys()
      .then((next) => !cancelled && setInfo(next))
      .catch((err: unknown) => !cancelled && setError(describeLineError(err)));
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!keys) return;
    const timer = setTimeout(() => setKeys(null), HIDE_AFTER_MS);
    return () => clearTimeout(timer);
  }, [keys]);

  function closeForm() {
    setAsking(false);
    setPassword("");
    setError(null);
  }

  async function reveal(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      setKeys(await revealLineKeys(password));
      closeForm();
    } catch (err) {
      setPassword("");
      setError(describeLineError(err));
    } finally {
      setBusy(false);
    }
  }

  if (!info) return error ? <Alert variant="error">{error}</Alert> : <p className="text-sm text-[#7c7683]">IDとキーを読み込んでいます...</p>;

  return (
    <div className="flex flex-col gap-4 rounded-xl border border-[#e7e4ea] px-4 py-4">
      <h3 className="text-sm font-semibold text-[#28232e]">IDとキー</h3>
      <dl className="flex flex-col gap-3">
        <CopyRow label="LINEのベーシックID" value={info.basicId} />
        <CopyRow label="チャネルID" value={info.channelId} />
        <CopyRow label="VAIXIOの顧客ID" value={info.customerId} />
        <CopyRow label="VAIXIOのWebhook URL" value={webhookUrl} />
        <CopyRow label="チャネルシークレット" value={keys?.channelSecret ?? masked(info.channelSecretHint)} copyable={keys !== null} />
        {info.accessTokenHint !== null && (
          <CopyRow label="チャネルアクセストークン（長期）" value={keys?.accessToken ?? masked(info.accessTokenHint)} copyable={keys !== null} />
        )}
      </dl>
      {info.accessTokenHint === null && <p className="text-xs leading-5 text-[#7c7683]">アクセストークンは、VAIXIOが自動で発行しています。</p>}
      {keys ? (
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="secondary" onClick={() => setKeys(null)}>キーを隠す</Button>
          <p className="text-xs text-[#7c7683]">1分たつと自動で隠れます。このキーがあれば、お店のLINEからメッセージを送れます。人に渡さないでください。</p>
        </div>
      ) : !info.canReveal ? (
        <p className="text-xs leading-5 text-[#7c7683]">
          Googleでログインしているアカウントでは、キーの末尾だけを表示します。全体はLINE Official Account Managerの「設定」→「Messaging API」で確認してください。
        </p>
      ) : asking ? (
        <form onSubmit={reveal} className="flex flex-col gap-3">
          <Field
            label="VAIXIOのログインパスワード"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            helperText="ほかの人に見られないように、もう一度確認します。表示したことは記録に残ります。"
          />
          {error && <Alert variant="error">{error}</Alert>}
          <div className="flex flex-wrap gap-3">
            <Button type="submit" isLoading={busy}>表示する</Button>
            <Button type="button" variant="secondary" disabled={busy} onClick={closeForm}>やめる</Button>
          </div>
        </form>
      ) : (
        <div>
          <Button variant="secondary" onClick={() => setAsking(true)}>キーの全体を表示</Button>
        </div>
      )}
    </div>
  );
}
