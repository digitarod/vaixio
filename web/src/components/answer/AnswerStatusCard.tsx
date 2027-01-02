import { useState } from "react";
import { Link } from "react-router-dom";
import type { AnswerOverview } from "../../api/ai-answer";
import { Alert } from "../ui/Alert";
import { Badge } from "../ui/Badge";
import { Button } from "../ui/Button";
import { Card } from "../ui/Card";

interface Props {
  data: AnswerOverview;
  busy: boolean;
  error: string | null;
  onToggle: (forwardingChecked: boolean) => void;
  onResume: () => void;
}

/** 自動応答を始める・止めるのと、始める前に確かめること。 */
export function AnswerStatusCard({ data, busy, error, onToggle, onResume }: Props) {
  const [checked, setChecked] = useState(false);
  const { usage } = data;
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-base font-semibold text-[#28232e]">自動応答</h2>
        {data.enabled ? <Badge tone="green">動いています</Badge> : <Badge>停止中</Badge>}
      </div>
      <p className="mt-3 text-sm leading-6 text-[#7c7683]">
        お客様がLINEで質問すると、下の資料だけをもとにAIがすぐに答えます。資料に無いことは答えず、スタッフに引き継ぎます。引き継いだ方への自動の返事は、12時間お休みします。
      </p>
      <p className="mt-2 text-sm text-[#7c7683]">
        使った回数：今日 {usage.today}／{usage.maxToday}回、今月 {usage.month.toLocaleString("ja-JP")}／{usage.maxMonth.toLocaleString("ja-JP")}回
      </p>
      <div className="mt-4 flex flex-col gap-3">
        {!data.lineConnected && (
          <Alert variant="warning">
            お店のLINE公式アカウントがまだつながっていません。<Link to="/line" className="underline">LINE設定</Link>から連携してください。
          </Alert>
        )}
        {!data.aiReady && <Alert variant="warning">AIの準備がまだできていません。担当者にお問い合わせください。</Alert>}
        {data.staffCount === 0 && (
          <Alert variant="warning">
            引き継ぎのお知らせを受け取るスタッフがいません。<Link to="/line" className="underline">LINE設定</Link>で登録してください。
          </Alert>
        )}
        {!data.enabled && (
          <div className="rounded-xl border border-[#e6e3ea] bg-[#fbfafc] px-4 py-3.5 text-sm leading-6 text-[#5d5765]">
            <p className="font-medium">始める前に、返事が2つ届かないようにしてください</p>
            <ol className="mt-1 list-decimal pl-5">
              <li>LINE Official Account Managerで、お店のアカウントを開きます。</li>
              <li>「設定」の「応答設定」で、「応答メッセージ」をオフにします。</li>
            </ol>
          </div>
        )}
        {!data.enabled && data.forwarding && (
          <label className="flex cursor-pointer items-start gap-3 text-sm leading-6 text-[#5d5765]">
            <input type="checkbox" className="mt-1 h-4 w-4 accent-brand-600" checked={checked} onChange={(e) => setChecked(e.target.checked)} />
            お客様のメッセージを転送しているほかのサービスが、質問に自動で返事をしないことを確かめました
          </label>
        )}
        {data.paused > 0 && (
          <div className="flex flex-wrap items-center gap-3 text-sm text-[#5d5765]">
            スタッフに引き継いで、自動の返事を休んでいるお客様：{data.paused}人
            <Button type="button" variant="secondary" disabled={busy} onClick={onResume}>全員の自動の返事を再開</Button>
          </div>
        )}
        {error && <Alert variant="error">{error}</Alert>}
        <div>
          <Button type="button" variant={data.enabled ? "secondary" : "primary"} isLoading={busy} onClick={() => onToggle(checked)}>
            {data.enabled ? "自動応答を止める" : "保存して自動応答を始める"}
          </Button>
        </div>
      </div>
    </Card>
  );
}
