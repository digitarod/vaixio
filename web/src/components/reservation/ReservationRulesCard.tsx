import { useId, useState } from "react";
import type { ReservationOptions } from "../../api/reservation";
import { Card } from "../ui/Card";
import { Field } from "../ui/Field";
import { toMinutes, toTime, WEEKDAYS } from "./options";

interface Props {
  options: ReservationOptions;
  onChange: (next: ReservationOptions) => void;
}

const INPUT = "rounded-xl border border-[#dedbe3] bg-[#fbfafc] px-3 py-2.5 text-sm text-[#211d27]";

function Choice({ label, value, choices, onChange }: { label: string; value: number; choices: Array<[number, string]>; onChange: (v: number) => void }) {
  const id = useId();
  const all: Array<[number, string]> = choices.some(([v]) => v === value) ? choices : [...choices, [value, String(value)]];
  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={id} className="text-[13px] font-medium text-[#5c5663]">{label}</label>
      <select id={id} className={INPUT} value={value} onChange={(e) => onChange(Number(e.target.value))}>
        {all.map(([v, text]) => <option key={v} value={v}>{text}</option>)}
      </select>
    </div>
  );
}

/** 営業時間と、予約の受け方。 */
export function ReservationRulesCard({ options, onChange }: Props) {
  const set = (patch: Partial<ReservationOptions>) => onChange({ ...options, ...patch });
  const setDay = (day: number, value: ReservationOptions["hours"][number]) => set({ hours: options.hours.map((h, i) => (i === day ? value : h)) });
  const [extra, setExtra] = useState(() => options.busyCalendars.filter((c) => c !== "primary").join(","));

  return (
    <Card>
      <h2 className="text-base font-semibold text-[#28232e]">2. 営業時間と受け方</h2>
      <p className="mt-2 text-sm leading-6 text-[#7c7683]">Googleカレンダーに予定がある時間は、自動で「空いていない」になります。臨時の休みや昼休みは、カレンダーに予定を入れてください。</p>
      <ul className="mt-4 flex flex-col gap-2.5">
        {options.hours.map((hours, day) => (
          <li key={WEEKDAYS[day]} className="flex min-h-11 flex-wrap items-center gap-3 text-sm text-[#211d27]">
            <label className="flex w-20 items-center gap-2">
              <input type="checkbox" className="h-4 w-4 accent-brand-600" aria-label={`${WEEKDAYS[day]}曜日に営業する`} checked={hours !== null} onChange={(e) => setDay(day, e.target.checked ? { open: 600, close: 1140 } : null)} />
              {WEEKDAYS[day]}曜日
            </label>
            {hours ? (
              <span className="flex items-center gap-2">
                <input type="time" className={INPUT} aria-label={`${WEEKDAYS[day]}曜日の始まり`} value={toTime(hours.open)} onChange={(e) => setDay(day, { ...hours, open: toMinutes(e.target.value) })} />
                〜
                <input type="time" className={INPUT} aria-label={`${WEEKDAYS[day]}曜日の終わり`} value={toTime(hours.close)} onChange={(e) => setDay(day, { ...hours, close: toMinutes(e.target.value, true) })} />
              </span>
            ) : (
              <span className="text-[#9a949f]">休み</span>
            )}
          </li>
        ))}
      </ul>
      <div className="mt-6 grid gap-4 sm:grid-cols-2">
        <Choice label="予約の始まりの間隔" value={options.slotMinutes} choices={[[15, "15分ごと"], [30, "30分ごと"], [60, "60分ごと"]]} onChange={(slotMinutes) => set({ slotMinutes })} />
        <Choice label="前後に空ける準備時間" value={options.bufferMinutes} choices={[[0, "なし"], [10, "10分"], [15, "15分"], [30, "30分"], [60, "60分"]]} onChange={(bufferMinutes) => set({ bufferMinutes })} />
        <Choice label="同時に受けられる数" value={options.capacity} choices={Array.from({ length: 20 }, (_, i) => [i + 1, `${i + 1}件`])} onChange={(capacity) => set({ capacity })} />
        <Choice label="何時間前まで受けるか" value={options.leadHours} choices={[[0, "直前まで"], [1, "1時間前"], [3, "3時間前"], [6, "6時間前"], [12, "12時間前"], [24, "24時間前"], [48, "2日前"]]} onChange={(leadHours) => set({ leadHours })} />
        <Choice label="何日先まで受けるか" value={options.horizonDays} choices={[[7, "7日先"], [14, "14日先"], [30, "30日先"], [60, "60日先"]]} onChange={(horizonDays) => set({ horizonDays })} />
        <Choice label="お客様が取り消せる締め切り" value={options.cancelHour} choices={Array.from({ length: 24 }, (_, i) => [i, `前日の${i}時まで`])} onChange={(cancelHour) => set({ cancelHour })} />
      </div>
      <div className="mt-5">
        <Field
          label="ほかに空きを調べるカレンダーのID（使う場合だけ）"
          value={extra}
          onChange={(e) => {
            setExtra(e.target.value);
            set({ busyCalendars: ["primary", ...e.target.value.split(",").map((v) => v.trim()).filter((v) => v !== "")] });
          }}
          helperText="普段のカレンダーは、入力しなくても調べます。複数ある場合は「,」で区切ります（4つまで）"
        />
      </div>
    </Card>
  );
}
