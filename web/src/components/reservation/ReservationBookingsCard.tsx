import { useState } from "react";
import type { ReservationBooking } from "../../api/reservation";
import { formatDateTimeJa } from "../../lib/format";
import { Button } from "../ui/Button";
import { Card } from "../ui/Card";

interface Props {
  bookings: ReservationBooking[];
  busy: boolean;
  onCancel: (id: string) => Promise<void>;
}

export function ReservationBookingsCard({ bookings, busy, onCancel }: Props) {
  const [confirming, setConfirming] = useState<string | null>(null);
  return (
    <Card>
      <h2 className="text-base font-semibold text-[#28232e]">これからの予約</h2>
      <p className="mt-2 text-sm leading-6 text-[#7c7683]">予約の取り消しは、Googleカレンダーではなくここで行ってください。お客様へは自動で連絡しないので、別に連絡をお願いします。</p>
      {bookings.length === 0 ? (
        <p className="mt-4 text-sm text-[#5c5663]">予約はまだありません。</p>
      ) : (
        <ul className="mt-4 divide-y divide-[#efecf2] rounded-xl border border-[#e6e3ea]" aria-label="これからの予約">
          {bookings.map((b) => (
            <li key={b.id} className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm text-[#211d27]">
              <span className="min-w-0 flex-1 break-words">
                {formatDateTimeJa(b.startsAt)}
                <span className="ml-3">{b.name}様</span>
                <span className="ml-3 text-[#7c7683]">{b.menu}</span>
              </span>
              {confirming === b.id ? (
                <>
                  <Button type="button" isLoading={busy} onClick={() => void onCancel(b.id).then(() => setConfirming(null))}>取り消す</Button>
                  <Button type="button" variant="secondary" disabled={busy} onClick={() => setConfirming(null)}>やめる</Button>
                </>
              ) : (
                <Button type="button" variant="ghost" aria-label={`${b.name}様の予約を取り消す`} onClick={() => setConfirming(b.id)}>取り消す</Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
