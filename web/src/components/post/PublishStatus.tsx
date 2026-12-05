import { useCallback, useEffect, useRef, useState } from "react";
import { callTool, describeToolError } from "../../api/tools";
import { Alert } from "../ui/Alert";
import { Button } from "../ui/Button";

const STATUS_LABELS: Record<string, string> = {
  PROCESSING_DOWNLOAD: "TikTokが動画を取得中です",
  PROCESSING_UPLOAD: "TikTokが動画を処理中です",
  SEND_TO_USER_INBOX: "TikTokアプリの受信箱に下書きが届きました",
  PUBLISH_COMPLETE: "投稿が完了しました",
  FAILED: "投稿に失敗しました",
};

/** これ以上状態が変わらないステータス（自動確認を止める）。 */
const FINAL_STATUSES = new Set(["SEND_TO_USER_INBOX", "PUBLISH_COMPLETE", "FAILED"]);
export const POLL_INTERVAL_MS = 5000;
/** 自動確認の上限回数（5秒×36回=約3分）。それ以降は「状態を確認」ボタンで確認する。 */
export const MAX_POLLS = 36;

/**
 * 今すぐ投稿した後の publish_id と、tiktok.post.status による状態表示。
 * TikTokのガイドライン（状態APIを問い合わせて利用者に状態を知らせる）に合わせ、
 * 完了・失敗になるまで自動で問い合わせる。手動の「状態を確認」ボタンも残す。
 */
export function PublishStatus({ publishId }: { publishId: string }) {
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [finished, setFinished] = useState(false);
  const polls = useRef(0);

  const check = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const data = await callTool<{ status: string; fail_reason?: string }>("tiktok.post.status", { publish_id: publishId });
      const label = STATUS_LABELS[data.status] ?? data.status;
      setStatus(data.fail_reason ? `${label}（${data.fail_reason}）` : label);
      if (FINAL_STATUSES.has(data.status)) setFinished(true);
    } catch (err) {
      setError(describeToolError(err));
      setFinished(true);
    } finally {
      setBusy(false);
    }
  }, [publishId]);

  useEffect(() => {
    if (finished) return;
    const timer = setInterval(() => {
      polls.current += 1;
      if (polls.current > MAX_POLLS) {
        clearInterval(timer);
        return;
      }
      void check();
    }, POLL_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [check, finished]);

  return (
    <div className="flex flex-col gap-3">
      <Alert variant="info">
        TikTokに送信しました（受付ID: <span className="font-mono text-xs">{publishId}</span>）。
        処理が終わってプロフィールに表示されるまで、数分かかることがあります。状態は自動で更新されます。
      </Alert>
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="secondary" isLoading={busy} onClick={() => void check()}>状態を確認</Button>
        <p className="text-sm text-[#3d3844]" role="status">{status ?? "状態を確認しています…"}</p>
      </div>
      {error && <Alert variant="error">{error}</Alert>}
    </div>
  );
}
