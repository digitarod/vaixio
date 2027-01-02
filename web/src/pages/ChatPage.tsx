import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../auth/AuthContext";
import { describeLineError, fetchLine, type LineOverview } from "../api/line";
import { LineIcon } from "../components/connections/platform-icons";
import { PageHeader } from "../components/layout/PageHeader";
import { Alert } from "../components/ui/Alert";
import { Badge } from "../components/ui/Badge";
import { Card } from "../components/ui/Card";
import { Spinner } from "../components/ui/Spinner";

/** 使えるチャットの一覧。仕様: specs/api-settings.md §4 */
export function ChatPage() {
  const { user } = useAuth();
  const [line, setLine] = useState<LineOverview | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchLine()
      .then((next) => !cancelled && setLine(next))
      .catch((err: unknown) => !cancelled && setError(describeLineError(err)));
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <section className="console-enter">
      <PageHeader eyebrow="CHAT" title="チャット設定" description="チャットから投稿や予約をするための設定です。使うものを選んでください。" />
      {error ? (
        <Alert variant="error">{error}</Alert>
      ) : line === null ? (
        <Spinner label="チャットの設定を読み込んでいます..." />
      ) : !line.available ? (
        <Alert variant="warning">この契約では、チャットからの投稿がまだ有効になっていません。担当者にお問い合わせください。</Alert>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2">
          <li>
            <Card>
              <div className="flex items-center justify-between gap-3">
                <h2 className="flex items-center gap-2 text-base font-semibold text-[#28232e]">
                  <LineIcon className="h-5 w-5" />
                  LINE
                </h2>
                {line.connected ? <Badge tone="green">連携済み</Badge> : <Badge>未連携</Badge>}
              </div>
              <p className="mt-3 text-sm leading-6 text-[#7c7683]">
                {line.connected
                  ? line.botName ? `「${line.botName}」と連携しています。` : "連携しています。"
                  : "お店のLINE公式アカウントをつなぐと、スタッフが送った写真を投稿できます。"}
              </p>
              <Link to="/line" className="mt-5 inline-flex rounded-xl border border-[#dedbe4] bg-white px-4 py-2.5 text-sm font-medium text-[#5d5765] hover:border-[#c9c3d4] hover:bg-[#f9f8fb]">
                LINEを設定する
              </Link>
            </Card>
          </li>
          {user?.reservationAvailable && (
            <li>
              <Card>
                <h2 className="text-base font-semibold text-[#28232e]">LINE予約</h2>
                <p className="mt-3 text-sm leading-6 text-[#7c7683]">お客様がLINEのトークで予約すると、Googleカレンダーに自動で入ります。</p>
                <Link to="/reservation" className="mt-5 inline-flex rounded-xl border border-[#dedbe4] bg-white px-4 py-2.5 text-sm font-medium text-[#5d5765] hover:border-[#c9c3d4] hover:bg-[#f9f8fb]">
                  LINE予約を設定する
                </Link>
              </Card>
            </li>
          )}
          {user?.answerAvailable && (
            <li>
              <Card>
                <h2 className="text-base font-semibold text-[#28232e]">AIの自動応答</h2>
                <p className="mt-3 text-sm leading-6 text-[#7c7683]">お客様がLINEで質問すると、お店の資料をもとにAIが答えます。</p>
                <Link to="/ai-answer" className="mt-5 inline-flex rounded-xl border border-[#dedbe4] bg-white px-4 py-2.5 text-sm font-medium text-[#5d5765] hover:border-[#c9c3d4] hover:bg-[#f9f8fb]">
                  自動応答を設定する
                </Link>
              </Card>
            </li>
          )}
        </ul>
      )}
    </section>
  );
}
