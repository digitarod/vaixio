import { useState } from "react";
import { describeLineError, type LineOverview, saveReviewNotice } from "../../api/line";
import { translateApiError } from "../../lib/errorMessages";
import { formatDateTimeJa } from "../../lib/format";
import { Alert } from "../ui/Alert";
import { Button } from "../ui/Button";
import { Card } from "../ui/Card";

/** 新しい口コミの通知（specs/review-reply.md §2・§6）。 */
export function LineReviewsCard({ line, onChange }: { line: LineOverview; onChange: (next: LineOverview) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { enabled, ai, checkedAt, error: lastError } = line.reviews;
  const shop = line.googleLocation;

  async function toggle() {
    setBusy(true);
    setError(null);
    try {
      onChange(await saveReviewNotice(!enabled));
    } catch (err) {
      setError(describeLineError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <h2 className="text-base font-semibold text-[#28232e]">5. 口コミの返信</h2>
      <p className="mt-2 text-sm leading-6 text-[#5c5663]">
        Googleに新しい口コミが届くと、スタッフのLINEにお知らせします。{ai && "AIが書いた返信の案も届きます。"}
        ボタンを押すまで、返信は公開されません。
      </p>
      <p className="mt-2 text-sm leading-6 text-[#5c5663]">お店のLINEに「口コミ」と送ると、まだ返信していない口コミを見られます。</p>

      <div className="mt-4 flex flex-col gap-3">
        {!shop && <Alert variant="warning">先に「2. 投稿先」でGoogleビジネスプロフィールの店舗を選んで、保存してください。</Alert>}
        {shop && line.senders.length === 0 && <Alert variant="warning">お知らせを受け取るスタッフがいません。「3. 写真を送れるスタッフ」で登録してください。</Alert>}
        {enabled && lastError && (
          <Alert variant="warning">
            {lastError === "LINE_SEND_FAILED"
              ? "LINEにお知らせを送れませんでした。LINE公式アカウントの今月の通数が残っているか確認してください。"
              : `口コミを確認できませんでした。${translateApiError(lastError)}`}
          </Alert>
        )}
        {error && <Alert variant="error">{error}</Alert>}
        <p className="text-sm text-[#211d27]">
          新しい口コミのお知らせ：<strong>{enabled ? "オン" : "オフ"}</strong>
          {enabled && checkedAt && <span className="ml-3 text-xs text-[#9a949f]">最後の確認 {formatDateTimeJa(checkedAt)}</span>}
        </p>
        <div>
          <Button type="button" isLoading={busy} disabled={!enabled && !shop} onClick={toggle}>{enabled ? "お知らせを止める" : "お知らせを受け取る"}</Button>
        </div>
        <p className="text-xs leading-5 text-[#9a949f]">
          オンにした後に書かれた口コミを、8時〜21時の間にお知らせします（30分ごとに確認）。1件につき、LINE公式アカウントの通数をスタッフの人数分使います。
        </p>
      </div>
    </Card>
  );
}
