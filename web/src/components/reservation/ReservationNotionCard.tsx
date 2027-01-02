import { useState } from "react";
import { Link } from "react-router-dom";
import { describeReservationError, type ReservationOverview } from "../../api/reservation";
import { type NotionOverview, saveNotionMenus, saveNotionRecord, syncNotionMenus } from "../../api/reservation-notion";
import { formatDateTimeJa } from "../../lib/format";
import { Alert } from "../ui/Alert";
import { Button } from "../ui/Button";
import { Card } from "../ui/Card";
import { MENU_FIELDS, RECORD_FIELDS } from "./notion-fields";
import { NotionTableForm } from "./NotionTableForm";

interface Props {
  notion: NotionOverview;
  onChange: (next: ReservationOverview) => void;
}

/** Notionへの予約の記録と、メニューの読み込み（specs/line-reservation.md §7）。 */
export function ReservationNotionCard({ notion, onChange }: Props) {
  const [editing, setEditing] = useState<"record" | "menus" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function run(action: () => Promise<ReservationOverview>) {
    setBusy(true);
    setError(null);
    try {
      onChange(await action());
    } catch (err) {
      setError(describeReservationError(err));
    } finally {
      setBusy(false);
    }
  }

  function open(target: "record" | "menus") {
    setError(null);
    setEditing(target);
  }

  return (
    <Card>
      <h2 className="text-base font-semibold text-[#28232e]">3. Notion（使う場合だけ）</h2>
      <p className="mt-2 text-sm leading-6 text-[#7c7683]">予約をNotionの表に記録したり、Notionの表からメニューを読み込んだりできます。</p>
      {!notion.connected && (
        <div className="mt-4">
          <Alert variant="warning">Notionがまだつながっていません。<Link to="/connections" className="underline">連携サービスを開く</Link></Alert>
        </div>
      )}
      {(notion.connected || notion.record) && (
        <section aria-label="予約の記録" className="mt-5 border-t border-[#eeeaf1] pt-5">
          <h3 className="text-sm font-semibold text-[#28232e]">予約の記録</h3>
          {editing === "record" ? (
            <NotionTableForm
              fields={RECORD_FIELDS}
              initial={notion.record}
              submitLabel="この表に記録する"
              onCancel={() => setEditing(null)}
              onSave={async (draft) => {
                onChange(await saveNotionRecord(draft));
                setEditing(null);
              }}
            />
          ) : notion.record ? (
            <>
              <p className="mt-2 text-sm leading-6 text-[#5c5663]">「{notion.record.sourceName}」に記録しています。新しい予約と取り消しが、1分ほどで入ります。</p>
              {notion.recordFailures > 0 && (
                <div className="mt-3">
                  <Alert variant="warning">Notionに書けていない予約が{notion.recordFailures}件あります。Notionの連携と表を確かめ、「変更」から保存し直してください。予約とGoogleカレンダーには影響ありません。</Alert>
                </div>
              )}
              <div className="mt-3 flex flex-wrap gap-3">
                <Button type="button" variant="secondary" disabled={busy || !notion.connected} onClick={() => open("record")}>変更</Button>
                <Button type="button" variant="ghost" disabled={busy} onClick={() => void run(() => saveNotionRecord(null))}>記録をやめる</Button>
              </div>
            </>
          ) : (
            <>
              <p className="mt-2 text-sm leading-6 text-[#7c7683]">これからの予約を、1件ずつ1行で書きます。表には「予約番号」用のテキストの列が必要です。Notionの行を直しても、予約は変わりません。</p>
              <Button type="button" variant="secondary" className="mt-3" onClick={() => open("record")}>記録する表を選ぶ</Button>
            </>
          )}
        </section>
      )}
      {(notion.connected || notion.menus) && (
        <section aria-label="メニューの読み込み" className="mt-5 border-t border-[#eeeaf1] pt-5">
          <h3 className="text-sm font-semibold text-[#28232e]">メニューの読み込み</h3>
          {editing === "menus" ? (
            <NotionTableForm
              fields={MENU_FIELDS}
              initial={notion.menus}
              submitLabel="この表から読み込む"
              onCancel={() => setEditing(null)}
              onSave={async ({ sourceId, columns }) => {
                onChange(await saveNotionMenus({ sourceId, columns }));
                setEditing(null);
              }}
            />
          ) : notion.menus ? (
            <>
              <p className="mt-2 text-sm leading-6 text-[#5c5663]">
                「{notion.menus.sourceName}」から、10分おきに読み込んでいます。
                {notion.menusSyncedAt && `最後に読み込んだのは${formatDateTimeJa(notion.menusSyncedAt)}です。`}
              </p>
              {notion.menusError && <div className="mt-3"><Alert variant="warning">{notion.menusError}</Alert></div>}
              <div className="mt-3 flex flex-wrap gap-3">
                <Button type="button" variant="secondary" isLoading={busy} onClick={() => void run(syncNotionMenus)}>今すぐ読み込む</Button>
                <Button type="button" variant="secondary" disabled={busy || !notion.connected} onClick={() => open("menus")}>変更</Button>
                <Button type="button" variant="ghost" disabled={busy} onClick={() => void run(() => saveNotionMenus(null))}>読み込みをやめる</Button>
              </div>
            </>
          ) : (
            <>
              <p className="mt-2 text-sm leading-6 text-[#7c7683]">今の「1. メニュー」は、Notionの内容に入れ替わります。読み込みをやめると、画面で直せるようになります。</p>
              <Button type="button" variant="secondary" className="mt-3" onClick={() => open("menus")}>読み込む表を選ぶ</Button>
            </>
          )}
        </section>
      )}
      {error && <div className="mt-4"><Alert variant="error">{error}</Alert></div>}
    </Card>
  );
}
