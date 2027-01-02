import { Link } from "react-router-dom";
import type { ReservationOverview } from "../../api/reservation";
import { Alert } from "../ui/Alert";
import { Badge } from "../ui/Badge";
import { Button } from "../ui/Button";
import { Card } from "../ui/Card";

interface Props {
  data: ReservationOverview;
  busy: boolean;
  error: string | null;
  onToggle: () => void;
}

/** 受付のオン・オフと、始める前に必要な準備。 */
export function ReservationStatusCard({ data, busy, error, onToggle }: Props) {
  return (
    <Card>
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-base font-semibold text-[#28232e]">受付</h2>
        {data.enabled ? <Badge tone="green">受付中</Badge> : <Badge>停止中</Badge>}
      </div>
      <p className="mt-2 text-sm leading-6 text-[#5c5663]">
        お客様がお店のLINEに「予約」と送ると、空いている日時をボタンで選んで予約できます。「予約確認」と送ると、予約の確認と取り消しができます。
      </p>
      <div className="mt-4 flex flex-col gap-3">
        {!data.lineConnected && (
          <Alert variant="warning">
            お店のLINEがまだつながっていません。<Link to="/line" className="underline">LINE設定を開く</Link>
          </Alert>
        )}
        {!data.calendarConnected && (
          <Alert variant="warning">
            Googleカレンダーがまだつながっていません。<Link to="/connections" className="underline">連携サービスを開く</Link>
          </Alert>
        )}
        {data.lineConnected && data.staffCount === 0 && (
          <Alert variant="warning">
            予約のお知らせを受け取るスタッフがいません。<Link to="/line" className="underline">LINE設定で登録する</Link>
          </Alert>
        )}
        {error && <Alert variant="error">{error}</Alert>}
        <div>
          <Button type="button" variant={data.enabled ? "secondary" : "primary"} isLoading={busy} onClick={onToggle}>
            {data.enabled ? "受付を止める" : "保存して受付を始める"}
          </Button>
        </div>
        <p className="text-xs leading-5 text-[#9a949f]">
          予約と取り消しのお知らせは、LINE公式アカウントの通数をスタッフの人数分使います。ほかのチャットボットも使っている場合は、「予約」に二重に返事をしないか確かめてください。
        </p>
      </div>
    </Card>
  );
}
