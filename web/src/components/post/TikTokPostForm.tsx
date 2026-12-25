import { useState } from "react";
import type { FormEvent } from "react";
import { callTool, type CreatorInfo, describeToolError } from "../../api/tools";
import { formatDateTimeJa } from "../../lib/format";
import { Alert } from "../ui/Alert";
import { Button } from "../ui/Button";
import { Card } from "../ui/Card";
import { ConsentNotice } from "./ConsentNotice";
import { PostFields } from "./PostFields";
import { PostPreview } from "./PostPreview";
import { PublishStatus } from "./PublishStatus";
import {
  buildTikTokRequest,
  COMMERCIAL_INCOMPLETE_HINT,
  consentKind,
  EMPTY_INPUT,
  isCommercialIncomplete,
  isTooLong,
  type TikTokPostInput,
  validateInput,
} from "./tiktok-post";

interface TikTokPostFormProps {
  accountName: string;
  creator: CreatorInfo;
  allowSchedule: boolean;
  maxUploadBytes?: number;
  /** 予約を登録したとき（予約一覧を再読み込みさせる） */
  onScheduled: () => void;
}

type Done = { kind: "published"; publishId: string } | { kind: "scheduled"; at: string };

/**
 * 2段階で実行する: 「内容を確認」= dry_run（TikTokには送らない）→「投稿する/予約する」= 本番。
 * 入力を変えたら確認をやり直させる（確認した内容と違うものが送られないように）。
 */
export function TikTokPostForm({ accountName, creator, allowSchedule, maxUploadBytes, onScheduled }: TikTokPostFormProps) {
  const [input, setInput] = useState<TikTokPostInput>(EMPTY_INPUT);
  const [preview, setPreview] = useState<Record<string, unknown> | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** 投稿し終えたら動画の選択欄も最初の状態に戻す */
  const [round, setRound] = useState(0);

  function change(next: TikTokPostInput) {
    setInput(next);
    setPreview(null);
    setDone(null);
    setError(null);
  }

  async function run(dryRun: boolean) {
    const problem = validateInput(input, new Date(), creator.maxVideoPostDurationSec);
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const { tool, args } = buildTikTokRequest(input, dryRun);
      const data = await callTool<Record<string, unknown>>(tool, args);
      if (dryRun) {
        setPreview(data);
      } else {
        setPreview(null);
        if (input.scheduledAt) {
          setDone({ kind: "scheduled", at: new Date(input.scheduledAt).toISOString() });
          onScheduled();
        } else {
          setDone({ kind: "published", publishId: String(data.publish_id) });
        }
        setInput(EMPTY_INPUT);
        setRound((n) => n + 1);
      }
    } catch (err) {
      setError(describeToolError(err));
    } finally {
      setBusy(false);
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    void run(preview === null);
  }

  // ガイドライン: 商業コンテンツをONにして種類が未選択なら投稿ボタンを押せなくし、理由をホバーで出す。
  // 動画がアカウントの上限秒数を超える場合も先へ進めない。
  const blockedReason = isCommercialIncomplete(input)
    ? COMMERCIAL_INCOMPLETE_HINT
    : isTooLong(input, creator.maxVideoPostDurationSec)
      ? "動画がこのアカウントで投稿できる長さを超えています。"
      : undefined;

  return (
    <Card>
      <form onSubmit={submit} noValidate className="flex flex-col gap-5">
        <PostFields key={round} input={input} creator={creator} allowSchedule={allowSchedule} maxUploadBytes={maxUploadBytes} onChange={change} />
        {preview && <PostPreview input={input} accountName={accountName} preview={preview} />}
        {error && <Alert variant="error">{error}</Alert>}
        {done?.kind === "published" && <PublishStatus publishId={done.publishId} />}
        {done?.kind === "scheduled" && <Alert variant="info">{formatDateTimeJa(done.at)} に予約しました。下の予約一覧で確認・取り消しができます。</Alert>}
        {input.mode === "direct" && preview && <ConsentNotice kind={consentKind(input)} />}
        <div className="flex flex-wrap gap-3">
          {preview === null ? (
            <span title={blockedReason}>
              <Button type="submit" isLoading={busy} disabled={blockedReason !== undefined}>内容を確認</Button>
            </span>
          ) : (
            <>
              <span title={blockedReason}>
                <Button type="submit" isLoading={busy} disabled={blockedReason !== undefined}>
                  {input.scheduledAt ? "予約する" : "投稿する"}
                </Button>
              </span>
              <Button type="button" variant="ghost" disabled={busy} onClick={() => setPreview(null)}>修正する</Button>
            </>
          )}
        </div>
      </form>
    </Card>
  );
}
