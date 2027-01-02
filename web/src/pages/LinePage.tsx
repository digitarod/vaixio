import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { describeLineError, fetchLine, type LineOverview } from "../api/line";
import { PageHeader } from "../components/layout/PageHeader";
import { LineConnectionCard } from "../components/line/LineConnectionCard";
import { LineDestinationsCard } from "../components/line/LineDestinationsCard";
import { LinePostingCard } from "../components/line/LinePostingCard";
import { LineReviewsCard } from "../components/line/LineReviewsCard";
import { LineSendersCard } from "../components/line/LineSendersCard";
import { Alert } from "../components/ui/Alert";
import { Spinner } from "../components/ui/Spinner";

/** LINEの写真投稿の設定。仕様: specs/dashboard-line-settings.md */
export function LinePage() {
  const [line, setLine] = useState<LineOverview | null>(null);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => setLine(await fetchLine()), []);

  useEffect(() => {
    let cancelled = false;
    fetchLine()
      .then((next) => {
        if (!cancelled) setLine(next);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(describeLineError(err));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const editable = line?.connected && line.managedBy === "dashboard";

  return (
    <section className="console-enter">
      <Link to="/chat" className="mb-5 inline-block text-sm text-brand-700 underline">チャット設定に戻る</Link>
      <PageHeader eyebrow="CHAT / LINE" title="LINE設定" description="お店のLINE公式アカウントをつなぎ、写真の投稿などに使うための設定です。" />
      {error ? (
        <Alert variant="error">{error}</Alert>
      ) : line === null ? (
        <Spinner label="LINEの設定を読み込んでいます..." />
      ) : !line.available ? (
        <Alert variant="warning">この契約ではLINEからの投稿がまだ有効になっていません。担当者にお問い合わせください。</Alert>
      ) : (
        <div className="flex max-w-3xl flex-col gap-6">
          <LineConnectionCard line={line} onChange={setLine} onReload={reload} />
          {editable && line.availableTargets.length > 0 && <LinePostingCard line={line} onChange={setLine} />}
          {editable && <LineSendersCard line={line} onReload={reload} />}
          {editable && <LineDestinationsCard line={line} onChange={setLine} onReload={reload} />}
          {editable && line.reviews.available && <LineReviewsCard line={line} onChange={setLine} />}
        </div>
      )}
    </section>
  );
}
