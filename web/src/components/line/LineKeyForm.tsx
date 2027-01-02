import { useState } from "react";
import type { FormEvent } from "react";
import { ApiError } from "../../api/client";
import { connectLine, describeLineError, type LineOverview } from "../../api/line";
import { checkLineKeys } from "../../lib/lineKeys";
import { Alert } from "../ui/Alert";
import { Button } from "../ui/Button";
import { Field } from "../ui/Field";
import { LineKeyGuide } from "./LineKeyGuide";

/** 続ける前に、お店に確かめること */
interface Question {
  kind: "account" | "webhook";
  message: string;
}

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
  const [question, setQuestion] = useState<Question | null>(null);
  const [switchAccount, setSwitchAccount] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  /** 確認への答えは、その時に貼ってあった値だけに使う。 */
  function resetAnswers() {
    setQuestion(null);
    setSwitchAccount(false);
  }

  async function save(answers: { switchAccount?: boolean; replaceWebhook?: boolean; keepExisting?: boolean } = {}) {
    const problem = checkLineKeys(channelId, channelSecret);
    setError(problem);
    if (problem) return;
    setBusy(true);
    try {
      onConnected(await connectLine({ channelId: channelId.trim(), channelSecret: channelSecret.trim(), switchAccount, ...answers }));
    } catch (err) {
      const code = err instanceof ApiError ? err.code : undefined;
      const message = (err instanceof ApiError && err.detail?.message) || "";
      if (answers.switchAccount) setSwitchAccount(true);
      if (code === "LINE_ACCOUNT_DIFFERENT") setQuestion({ kind: "account", message });
      else if (code === "LINE_WEBHOOK_IN_USE") setQuestion({ kind: "webhook", message });
      else setError(describeLineError(err));
    } finally {
      setBusy(false);
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    void save();
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <LineKeyGuide />
      {line.tokenMode === "manual" && (
        <Alert variant="info">
          つなぎ直すと、アクセストークンはVAIXIOが自動で用意します。前に発行したトークンは、ほかのサービスが使っているかもしれないため、LINE側では取り消しません。
        </Alert>
      )}
      <Field label="チャネルID（Channel ID）" inputMode="numeric" autoComplete="off" required value={channelId} onChange={(e) => { setChannelId(e.target.value); resetAnswers(); }} helperText="数字だけの番号です。" />
      <Field
        label="チャネルシークレット（Channel secret）"
        type="password"
        autoComplete="off"
        required
        value={channelSecret}
        onChange={(e) => { setChannelSecret(e.target.value); resetAnswers(); }}
        helperText="英字と数字が混ざった長い文字です。暗号化して保存します。保存した後は末尾の4文字だけを表示します。"
      />
      {error && <Alert variant="error">{error}</Alert>}
      {question?.kind === "account" ? (
        <div className="flex flex-col gap-3">
          <Alert variant="warning">
            <p className="font-medium">今と違うLINE公式アカウントです。切り替えますか？</p>
            <p className="mt-1">{question.message}</p>
            <p className="mt-1">切り替えると、今のアカウントに届いたメッセージには反応しなくなります。写真を送るスタッフの登録も、やり直しが必要なことがあります。</p>
          </Alert>
          <div className="flex flex-wrap gap-3">
            <Button type="button" disabled={busy} onClick={resetAnswers}>切り替えない</Button>
            <Button type="button" variant="secondary" isLoading={busy} onClick={() => void save({ switchAccount: true })}>このアカウントに切り替える</Button>
          </div>
        </div>
      ) : question?.kind === "webhook" ? (
        <div className="flex flex-col gap-3">
          <Alert variant="warning">
            このLINEは別のサービスと連携中です（<span className="break-all">{question.message}</span>）。
            LINEの通知はVAIXIOが受け取るように切り替えます。今のサービスも使い続ける場合は、VAIXIOから転送できます。
          </Alert>
          <div className="flex flex-wrap gap-3">
            <Button type="button" isLoading={busy} onClick={() => void save({ replaceWebhook: true, keepExisting: true })}>今のサービスにも転送する</Button>
            <Button type="button" variant="secondary" disabled={busy} onClick={() => void save({ replaceWebhook: true })}>VAIXIOだけにする</Button>
            <Button type="button" variant="secondary" disabled={busy} onClick={resetAnswers}>やめる</Button>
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
