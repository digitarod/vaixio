import type { ReservationMenu } from "../../api/reservation";
import { Button } from "../ui/Button";
import { Card } from "../ui/Card";
import { Field } from "../ui/Field";
import { newMenu } from "./options";

const MAX_MENUS = 12;

interface Props {
  menus: ReservationMenu[];
  /** Notionから読み込んでいる間は、画面では直せない */
  fromNotion: boolean;
  onChange: (next: ReservationMenu[]) => void;
}

export function ReservationMenusCard({ menus, fromNotion, onChange }: Props) {
  const update = (id: string, patch: Partial<ReservationMenu>) => onChange(menus.map((m) => (m.id === id ? { ...m, ...patch } : m)));

  if (fromNotion) {
    return (
      <Card>
        <h2 className="text-base font-semibold text-[#28232e]">1. メニュー</h2>
        <p className="mt-2 text-sm leading-6 text-[#7c7683]">Notionから読み込んでいます。直す時は、Notionの表を直してください。</p>
        {menus.length === 0 && <p className="mt-3 text-sm text-[#5c5663]">受付中のメニューがありません。</p>}
        <ul className="mt-4 flex flex-col gap-2 text-sm text-[#211d27]">
          {menus.map((m) => (
            <li key={m.id}>{m.name}（{m.minutes}分{m.price !== null && `・${m.price.toLocaleString("ja-JP")}円`}）</li>
          ))}
        </ul>
      </Card>
    );
  }

  return (
    <Card>
      <h2 className="text-base font-semibold text-[#28232e]">1. メニュー</h2>
      <p className="mt-2 text-sm leading-6 text-[#7c7683]">お客様が選ぶメニューです。{MAX_MENUS}個まで登録できます。料金は空欄なら表示しません。</p>
      <ul className="mt-4 flex flex-col gap-4">
        {menus.map((menu, index) => (
          <li key={menu.id} aria-label={`メニュー${index + 1}`} className="rounded-xl border border-[#e6e3ea] p-4">
            <div className="grid gap-4 sm:grid-cols-[2fr_1fr_1fr]">
              <Field label="名前" value={menu.name} maxLength={40} onChange={(e) => update(menu.id, { name: e.target.value })} />
              <Field label="所要時間（分）" type="number" min={5} max={480} value={menu.minutes || ""} onChange={(e) => update(menu.id, { minutes: Number(e.target.value) })} />
              <Field label="料金（円）" type="number" min={0} value={menu.price ?? ""} onChange={(e) => update(menu.id, { price: e.target.value === "" ? null : Number(e.target.value) })} />
            </div>
            <div className="mt-3 flex items-center justify-between gap-3">
              <label className="flex items-center gap-2 text-sm text-[#211d27]">
                <input type="checkbox" className="h-4 w-4 accent-brand-600" checked={menu.active} onChange={(e) => update(menu.id, { active: e.target.checked })} />
                受付中
              </label>
              <Button type="button" variant="ghost" onClick={() => onChange(menus.filter((m) => m.id !== menu.id))}>削除</Button>
            </div>
          </li>
        ))}
      </ul>
      {menus.length < MAX_MENUS && (
        <Button type="button" variant="secondary" className="mt-4" onClick={() => onChange([...menus, newMenu(menus)])}>メニューを追加</Button>
      )}
    </Card>
  );
}
