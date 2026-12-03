import { useState } from "react";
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

/** 今すぐ投稿した後の publish_id と、tiktok.post.status による状態確認。 */
export function PublishStatus({ publishId }: { publishId: string }) {
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function check() {
    setBusy(true);
    setError(null);
    try {
      const data = await callTool<{ status: string; fail_reason?: string }>("tiktok.post.status", { publish_id: publishId });
      const label = STATUS_LABELS[data.status] ?? data.status;
      setStatus(data.fail_reason ? `${label}（${data.fail_reason}）` : label);
    } catch (err) {
      setError(describeToolError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <Alert variant="info">
        TikTokに送信しました（受付ID: <span className="font-mono text-xs">{publishId}</span>）。反映まで1分ほどかかることがあります。
      </Alert>
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="secondary" isLoading={busy} onClick={check}>状態を確認</Button>
        {status && <p className="text-sm text-[#3d3844]" role="status">{status}</p>}
      </div>
      {error && <Alert variant="error">{error}</Alert>}
    </div>
  );
}
