import { useEffect, useState } from "react";
import { describeLineError, fetchLine, type LineOverview } from "../../api/line";
import { Alert } from "../ui/Alert";
import { Button } from "../ui/Button";
import { ManagerLink, Path } from "./LineKeyGuide";

const INTERVAL_MS = 5_000;
const GIVE_UP_MS = 5 * 60_000;

interface Props {
  onChange: (next: LineOverview) => void;
}

/** 手順3: 「Webhookの利用」がオンになるのを待ち、なったら自動で進める（specs/line-easy-connect.md §1）。 */
export function LineWebhookWait({ onChange }: Props) {
  const [waiting, setWaiting] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!waiting) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const startedAt = Date.now();
    const check = async () => {
      try {
        const next = await fetchLine();
        if (cancelled) return;
        setError(null);
        // 一時的に確かめられない時（unknown）は、そのまま待つ
        if (!next.connected || next.webhook.status === "active" || next.webhook.status === "other_url") return onChange(next);
      } catch (err) {
        if (cancelled) return;
        setError(describeLineError(err));
      }
      if (Date.now() - startedAt >= GIVE_UP_MS) setWaiting(false);
      else timer = setTimeout(() => void check(), INTERVAL_MS);
    };
    timer = setTimeout(() => void check(), INTERVAL_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [waiting, onChange]);

  return (
    <div className="mt-4 flex flex-col gap-3">
      <Alert variant="warning">
        <p>あと1つです。<ManagerLink />で次の順に押し、「Webhook」をオンにしてください。</p>
        <Path items={["設定", "応答設定", "Webhook"]} />
        <p>オンにするまで、LINEのメッセージは届きません。</p>
      </Alert>
      {error && <Alert variant="error">{error}</Alert>}
      {waiting ? (
        <p role="status" className="text-sm text-[#5c5663]">オンになるのを待っています。なったら、この画面が自動で変わります。</p>
      ) : (
        <div><Button variant="secondary" onClick={() => setWaiting(true)}>もう一度確かめる</Button></div>
      )}
    </div>
  );
}
