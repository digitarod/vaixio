import { useEffect, useId, useState } from "react";
import { type AnswerSourceConfig, describeAnswerError, fetchNotionTable, fetchNotionTables } from "../../api/ai-answer";
import { Alert } from "../ui/Alert";
import { Button } from "../ui/Button";
import { Spinner } from "../ui/Spinner";

interface Props {
  busy: boolean;
  onAdd: (config: AnswerSourceConfig) => void;
  onCancel: () => void;
}

/** 資料にするNotionの表と列を選ぶ。 */
export function NotionSourceForm({ busy, onAdd, onCancel }: Props) {
  const selectId = useId();
  const [tables, setTables] = useState<Array<{ id: string; name: string }> | null>(null);
  const [tableId, setTableId] = useState("");
  const [columns, setColumns] = useState<Array<{ id: string; name: string }> | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchNotionTables()
      .then((r) => !cancelled && setTables(r.sources))
      .catch((err: unknown) => !cancelled && setError(describeAnswerError(err)));
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!tableId) return;
    let cancelled = false;
    fetchNotionTable(tableId)
      .then((table) => !cancelled && setColumns(table.columns))
      .catch((err: unknown) => !cancelled && setError(describeAnswerError(err)));
    return () => {
      cancelled = true;
    };
  }, [tableId]);

  return (
    <div className="flex flex-col gap-4 rounded-xl border border-[#e6e3ea] p-4">
      {error && <Alert variant="error">{error}</Alert>}
      {tables === null ? (
        !error && <Spinner label="Notionの表を読み込んでいます..." />
      ) : (
        <div className="flex flex-col gap-2">
          <label htmlFor={selectId} className="text-[13px] font-medium text-[#5c5663]">Notionの表</label>
          <select
            id={selectId}
            className="w-full rounded-xl border border-[#dedbe3] bg-[#fbfafc] px-3 py-2.5 text-sm text-[#211d27]"
            value={tableId}
            onChange={(e) => {
              setTableId(e.target.value);
              setColumns(null);
              setSelected([]);
              setError(null);
            }}
          >
            <option value="">選んでください</option>
            {tables.map((table) => <option key={table.id} value={table.id}>{table.name}</option>)}
          </select>
        </div>
      )}
      {columns && (
        <fieldset>
          <legend className="text-[13px] font-medium text-[#5c5663]">AIに渡す列（10個まで）</legend>
          <p className="mt-1 text-xs leading-5 text-[#8a8490]">お客様に見せてよい列だけを選んでください。</p>
          <div className="mt-2 flex flex-col gap-2">
            {columns.map((column) => (
              <label key={column.id} className="flex cursor-pointer items-center gap-3 text-sm text-[#5d5765]">
                <input
                  type="checkbox"
                  className="h-4 w-4 accent-brand-600"
                  checked={selected.includes(column.id)}
                  disabled={!selected.includes(column.id) && selected.length >= 10}
                  onChange={() => setSelected((now) => (now.includes(column.id) ? now.filter((id) => id !== column.id) : [...now, column.id]))}
                />
                {column.name}
              </label>
            ))}
          </div>
        </fieldset>
      )}
      <div className="flex flex-wrap gap-3">
        <Button type="button" isLoading={busy} disabled={selected.length === 0} onClick={() => onAdd({ kind: "notion", sourceId: tableId, columnIds: selected })}>この表を読み込む</Button>
        <Button type="button" variant="secondary" disabled={busy} onClick={onCancel}>やめる</Button>
      </div>
    </div>
  );
}
