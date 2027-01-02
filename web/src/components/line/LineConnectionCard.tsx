import { useState } from "react";
import { describeLineError, disconnectLine, type LineOverview } from "../../api/line";
import { Alert } from "../ui/Alert";
import { Badge } from "../ui/Badge";
import { Button } from "../ui/Button";
import { Card } from "../ui/Card";
import { LineKeyForm } from "./LineKeyForm";
import { LineKeysPanel } from "./LineKeysPanel";
import { LineSetupSteps } from "./LineSetupSteps";
import { LineWebhookWait } from "./LineWebhookWait";

interface Props {
  line: LineOverview;
  onChange: (next: LineOverview) => void;
  onReload: () => Promise<void>;
}

const WEBHOOK_BADGE = {
  active: { label: "受信できます", tone: "green" },
  inactive: { label: "Webhookがオフ", tone: "amber" },
  other_url: { label: "別のURLが設定中", tone: "red" },
  unknown: { label: "状態を確認できません", tone: "slate" },
} as const;

/** キーの登録・変更・連携解除（specs/dashboard-line-settings.md §3・§6）。 */
export function LineConnectionCard({ line, onChange, onReload }: Props) {
  const [editing, setEditing] = useState(false);
  const [confirmingDisconnect, setConfirmingDisconnect] = useState(false);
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

  function connected(next: LineOverview) {
    setEditing(false);
    setError(null);
    onChange(next);
  }

  const disconnect = () =>
    run(async () => {
      await disconnectLine();
      setConfirmingDisconnect(false);
      await onReload();
    });

  const badge = WEBHOOK_BADGE[line.webhook.status];

  return (
    <Card>
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="text-base font-semibold text-[#28232e]">1. LINE公式アカウント</h2>
        {line.connected ? <Badge tone={badge.tone}>{badge.label}</Badge> : <Badge>未連携</Badge>}
      </div>

      {line.connected && (
        <p className="mt-3 text-sm text-[#5c5663]">
          {line.botName ? <>「<span className="font-medium text-[#211d27]">{line.botName}</span>」と連携しています。</> : "連携しています。"}
        </p>
      )}
      {line.managedBy === "config" && (
        <div className="mt-4">
          <Alert variant="info">
            今は担当者が設定した内容で動いています。下でキーを登録すると、投稿先やスタッフを引き継いで、この画面で変更できるようになります。
          </Alert>
        </div>
      )}
      {line.connected && !editing && line.webhook.status === "inactive" && <LineWebhookWait onChange={onChange} />}
      {line.connected && line.webhook.status === "other_url" && (
        <div className="mt-4">
          <Alert variant="error">LINEのWebhook URLがVAIXIO以外になっているため、写真が届きません。もう一度キーを登録すると設定し直します。</Alert>
        </div>
      )}

      {!line.connected ? (
        <LineSetupSteps line={line} onConnected={connected} />
      ) : editing ? (
        <div className="mt-5">
          <LineKeyForm line={line} onConnected={connected} onBack={() => setEditing(false)} backLabel="キャンセル" />
        </div>
      ) : (
        <div className="mt-5 flex flex-col gap-4">
          {line.managedBy === "dashboard" && <LineKeysPanel webhookUrl={line.webhook.url} />}
          {error && <Alert variant="error">{error}</Alert>}
          {confirmingDisconnect ? (
            <>
              <Alert variant="warning">連携を解除すると、LINEからの投稿が止まり、登録したキーとスタッフの一覧が消えます。
                {line.destinations.length > 0 &&
                  "ほかのサービスへの転送も止まります。使い続けるサービスがある場合は、LINE Official Account Managerの「設定」→「Messaging API」にある「Webhook URL」をそのサービスのURLに変えてください。"}
              </Alert>
              <div className="flex flex-wrap gap-3">
                <Button isLoading={busy} onClick={() => void disconnect()}>解除する</Button>
                <Button variant="secondary" disabled={busy} onClick={() => setConfirmingDisconnect(false)}>やめる</Button>
              </div>
            </>
          ) : (
            <div className="flex flex-wrap gap-3">
              <Button variant="secondary" onClick={() => setEditing(true)}>
                {line.managedBy === "config" ? "キーを登録する" : "キーを変更"}
              </Button>
              <Button variant="secondary" isLoading={busy} onClick={() => void run(onReload)}>状態を再確認</Button>
              {line.managedBy === "dashboard" && (
                <Button variant="ghost" onClick={() => setConfirmingDisconnect(true)}>連携を解除</Button>
              )}
            </div>
          )}
        </div>
      )}
    </Card>
  );
}
