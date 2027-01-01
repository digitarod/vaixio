import { useState } from "react";
import type { FormEvent } from "react";
import { ApiError } from "../../api/client";
import { connectLine, describeLineError, disconnectLine, type LineOverview } from "../../api/line";
import { Alert } from "../ui/Alert";
import { Badge } from "../ui/Badge";
import { Button } from "../ui/Button";
import { Card } from "../ui/Card";
import { Field } from "../ui/Field";
import { LineKeyGuide } from "./LineKeyGuide";
import { LineKeysPanel } from "./LineKeysPanel";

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
  const [editing, setEditing] = useState(!line.connected);
  const [channelSecret, setChannelSecret] = useState("");
  const [accessToken, setAccessToken] = useState("");
  const [otherWebhook, setOtherWebhook] = useState<string | null>(null);
  const [confirmingDisconnect, setConfirmingDisconnect] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      if (err instanceof ApiError && err.code === "LINE_WEBHOOK_IN_USE") setOtherWebhook(err.detail?.message ?? "");
      else setError(describeLineError(err));
    } finally {
      setBusy(false);
    }
  }

  const save = (replaceWebhook: boolean, keepExisting = false) =>
    run(async () => {
      const next = await connectLine({ channelSecret, accessToken, replaceWebhook, keepExisting });
      closeForm();
      onChange(next);
    });

  function closeForm() {
    setChannelSecret("");
    setAccessToken("");
    setOtherWebhook(null);
    setError(null);
    setEditing(false);
  }

  const disconnect = () =>
    run(async () => {
      await disconnectLine();
      setConfirmingDisconnect(false);
      setEditing(true);
      await onReload();
    });

  function submit(e: FormEvent) {
    e.preventDefault();
    void save(false);
  }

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
      {line.connected && line.webhook.status === "inactive" && (
        <div className="mt-4">
          <Alert variant="warning">
            LINE Developersの「Messaging API設定」で「Webhookの利用」をオンにしてください。オンにするまで写真は届きません。
          </Alert>
        </div>
      )}
      {line.connected && line.webhook.status === "other_url" && (
        <div className="mt-4">
          <Alert variant="error">LINEのWebhook URLがVAIXIO以外になっているため、写真が届きません。もう一度キーを登録すると設定し直します。</Alert>
        </div>
      )}

      {editing ? (
        <form onSubmit={submit} className="mt-5 flex flex-col gap-4">
          <LineKeyGuide />
          <Field
            label="チャネルシークレット"
            type="password"
            autoComplete="off"
            required
            value={channelSecret}
            onChange={(e) => setChannelSecret(e.target.value)}
          />
          <Field
            label="チャネルアクセストークン（長期）"
            type="password"
            autoComplete="off"
            required
            value={accessToken}
            onChange={(e) => setAccessToken(e.target.value)}
            helperText="暗号化して保存します。保存した後は末尾の4文字だけを表示します。"
          />
          {error && <Alert variant="error">{error}</Alert>}
          {otherWebhook !== null ? (
            <div className="flex flex-col gap-3">
              <Alert variant="warning">
                このLINEは別のサービスと連携中です（<span className="break-all">{otherWebhook}</span>）。
                LINEの通知はVAIXIOが受け取るように切り替えます。今のサービスも使い続ける場合は、VAIXIOから転送できます。
              </Alert>
              <div className="flex flex-wrap gap-3">
                <Button type="button" isLoading={busy} onClick={() => void save(true, true)}>今のサービスにも転送する</Button>
                <Button type="button" variant="secondary" disabled={busy} onClick={() => void save(true)}>VAIXIOだけにする</Button>
                <Button type="button" variant="secondary" disabled={busy} onClick={() => setOtherWebhook(null)}>やめる</Button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap gap-3">
              <Button type="submit" isLoading={busy}>確認して保存</Button>
              {line.connected && <Button type="button" variant="secondary" disabled={busy} onClick={closeForm}>キャンセル</Button>}
            </div>
          )}
        </form>
      ) : (
        <div className="mt-5 flex flex-col gap-4">
          {line.managedBy === "dashboard" && <LineKeysPanel webhookUrl={line.webhook.url} />}
          {error && <Alert variant="error">{error}</Alert>}
          {confirmingDisconnect ? (
            <>
              <Alert variant="warning">連携を解除すると、LINEからの投稿が止まり、登録したキーとスタッフの一覧が消えます。
                {line.destinations.length > 0 &&
                  "ほかのサービスへの転送も止まります。使い続けるサービスがある場合は、LINE Developersの「Webhook URL」をそのサービスのURLに変えてください。"}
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
