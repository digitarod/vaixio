import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { cancelBooking, describeReservationError, fetchReservation, type ReservationOptions, type ReservationOverview, saveReservation } from "../api/reservation";
import { PageHeader } from "../components/layout/PageHeader";
import { optionsProblem } from "../components/reservation/options";
import { ReservationBookingsCard } from "../components/reservation/ReservationBookingsCard";
import { ReservationMenusCard } from "../components/reservation/ReservationMenusCard";
import { ReservationNotionCard } from "../components/reservation/ReservationNotionCard";
import { ReservationRulesCard } from "../components/reservation/ReservationRulesCard";
import { ReservationStatusCard } from "../components/reservation/ReservationStatusCard";
import { Alert } from "../components/ui/Alert";
import { Button } from "../components/ui/Button";
import { Spinner } from "../components/ui/Spinner";

/** LINE予約の設定。仕様: specs/line-reservation.md §9 */
export function ReservationPage() {
  const [data, setData] = useState<ReservationOverview | null>(null);
  const [options, setOptions] = useState<ReservationOptions | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** 押したボタンの近くに結果を出す */
  const [place, setPlace] = useState<"status" | "form" | "list">("form");
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetchReservation()
      .then((next) => {
        if (cancelled) return;
        setData(next);
        setOptions(next.options);
      })
      .catch((err: unknown) => !cancelled && setError(describeReservationError(err)));
    return () => {
      cancelled = true;
    };
  }, []);

  async function run(action: () => Promise<ReservationOverview>): Promise<boolean> {
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      setData(await action());
      return true;
    } catch (err) {
      setError(describeReservationError(err));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function save(enabled: boolean, next: ReservationOptions) {
    const problem = optionsProblem(next);
    if (problem) {
      setSaved(false);
      return setError(problem);
    }
    if (await run(() => saveReservation(enabled, next))) setSaved(true);
  }

  function edit(next: ReservationOptions) {
    setOptions(next);
    setSaved(false);
  }

  return (
    <section className="console-enter">
      <Link to="/chat" className="mb-5 inline-block text-sm text-brand-700 underline">チャット設定に戻る</Link>
      <PageHeader eyebrow="CHAT / RESERVATION" title="LINE予約" description="お店のお客様がLINEのトークだけで予約でき、Googleカレンダーに自動で入ります。" />
      {!data || !options ? (
        error ? <Alert variant="error">{error}</Alert> : <Spinner label="LINE予約の設定を読み込んでいます..." />
      ) : (
        <div className="flex max-w-3xl flex-col gap-6">
          {/* 止める時は、保存していない入力を巻き込まない */}
          <ReservationStatusCard data={data} busy={busy} error={place === "status" ? error : null} onToggle={() => {
            setPlace("status");
            void save(!data.enabled, data.enabled ? data.options : options);
          }} />
          <ReservationMenusCard menus={options.menus} fromNotion={Boolean(data.notion?.menus)} onChange={(menus) => edit({ ...options, menus })} />
          <ReservationRulesCard options={options} onChange={edit} />
          {error && place === "form" && <Alert variant="error">{error}</Alert>}
          {saved && place === "form" && <Alert variant="info">保存しました。</Alert>}
          <div>
            <Button type="button" isLoading={busy} onClick={() => {
              setPlace("form");
              void save(data.enabled, options);
            }}>設定を保存</Button>
          </div>
          {data.notion && (
            <ReservationNotionCard
              notion={data.notion}
              onChange={(next) => {
                setData(next);
                // メニュー以外の、保存していない入力は残す
                if (next.notion?.menus || data.notion?.menus) setOptions({ ...options, menus: next.options.menus });
              }}
            />
          )}
          {error && place === "list" && <Alert variant="error">{error}</Alert>}
          <ReservationBookingsCard bookings={data.upcoming} busy={busy} onCancel={async (id) => {
            setPlace("list");
            await run(() => cancelBooking(id));
          }} />
        </div>
      )}
    </section>
  );
}
