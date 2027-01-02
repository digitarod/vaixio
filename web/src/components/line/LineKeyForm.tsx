import { useState } from "react";
import type { FormEvent } from "react";
import { ApiError } from "../../api/client";
import { connectLine, describeLineError, type LineOverview } from "../../api/line";
import { checkLineKeys } from "../../lib/lineKeys";
import { Alert } from "../ui/Alert";
import { Button } from "../ui/Button";
import { Field } from "../ui/Field";
import { LineKeyGuide } from "./LineKeyGuide";

interface Props {
  line: LineOverview;
  onConnected: (next: LineOverview) => void;
  /** 前に戻る、またはやめる */
  onBack: () => void;
  backLabel: string;
}

/** チャネルIDとチャネルシークレットの入力（specs/line-easy-connect.md §1・§2）。 */
export function LineKeyForm({ line, onConnected, onBack, backLabel }: Props) {
  const [channelId, setChannelId] = useState("");
  const [channelSecret, setChannelSecret] = useState("");
  const [otherWebhook, setOtherWebhook] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function save(replaceWebhook: boolean, keepExisting = false) {
    const problem = checkLineKeys(channelId, channelSecret);
    setError(problem);
    if (problem) return;
    setBusy(true);
    try {
      onConnected(await connectLine({ channelId: channelId.trim(), channelSecret: channelSecret.trim(), replaceWebhook, keepExisting }));
    } catch (err) {
      if (err instanceof ApiError && err.code === "LINE_WEBHOOK_IN_USE") setOtherWebhook(err.detail?.message ?? "");
      else setError(describeLineError(err));
    } finally {
      setBusy(false);
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    void save(false);
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <LineKeyGuide />
      {line.tokenMode === "manual" && (
        <Alert variant="info">
          つなぎ直すと、アクセストークンはVAIXIOが自動で用意します。前に発行したトークンは、ほかのサービスが使っているかもしれないため、LINE側では取り消しません。
        </Alert>
      )}
      <Field label="チャネルID（Channel ID）" inputMode="numeric" autoComplete="off" required value={channelId} onChange={(e) => setChannelId(e.target.value)} helperText="数字だけの番号です。" />
      <Field
        label="チャネルシークレット（Channel secret）"
        type="password"
        autoComplete="off"
        required
        value={channelSecret}
        onChange={(e) => setChannelSecret(e.target.value)}
        helperText="英字と数字が混ざった長い文字です。暗号化して保存します。保存した後は末尾の4文字だけを表示します。"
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
          <Button type="submit" isLoading={busy}>つなぐ</Button>
          <Button type="button" variant="secondary" disabled={busy} onClick={onBack}>{backLabel}</Button>
        </div>
      )}
    </form>
  );
}
