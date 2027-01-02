import { useEffect, useId, useState } from "react";
import { describeReservationError } from "../../api/reservation";
import { fetchNotionSource, fetchNotionSources, type NotionColumn, type NotionRecordConfig } from "../../api/reservation-notion";
import { Alert } from "../ui/Alert";
import { Button } from "../ui/Button";
import { Spinner } from "../ui/Spinner";
import { columnsProblem, guessColumns, type NotionField } from "./notion-fields";

type Draft = Omit<NotionRecordConfig, "sourceName">;

interface Props {
  fields: NotionField[];
  initial: { sourceId: string; columns: Record<string, string | null>; statusNames?: Draft["statusNames"] } | null;
  submitLabel: string;
  /** 失敗した時は投げる */
  onSave: (draft: Draft) => Promise<void>;
  onCancel: () => void;
}

const DEFAULT_NAMES = { booked: "予約", cancelled: "取り消し" };

function Select({ label, value, onChange, children }: { label: string; value: string; onChange: (v: string) => void; children: React.ReactNode }) {
  const id = useId();
  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={id} className="text-[13px] font-medium text-[#5c5663]">{label}</label>
      <select id={id} className="w-full rounded-xl border border-[#dedbe3] bg-[#fbfafc] px-3 py-2.5 text-sm text-[#211d27]" value={value} onChange={(e) => onChange(e.target.value)}>
        {children}
      </select>
    </div>
  );
}

/** Notionの表と、どの列を使うかを選ぶ。 */
export function NotionTableForm({ fields, initial, submitLabel, onSave, onCancel }: Props) {
  const [sources, setSources] = useState<Array<{ id: string; name: string }> | null>(null);
  const [sourceId, setSourceId] = useState(initial?.sourceId ?? "");
  const [columns, setColumns] = useState<NotionColumn[] | null>(null);
  const [selected, setSelected] = useState(initial?.columns ?? {});
  const [names, setNames] = useState(initial?.statusNames ?? DEFAULT_NAMES);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetchNotionSources()
      .then((r) => !cancelled && setSources(r.sources))
      .catch((err: unknown) => !cancelled && setError(describeReservationError(err)));
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!sourceId) return;
    let cancelled = false;
    fetchNotionSource(sourceId)
      .then((source) => {
        if (cancelled) return;
        setColumns(source.columns);
        // 保存済みの表なら、選んである列のうち今もあるものを残す
        const kept = sourceId === initial?.sourceId ? initial.columns : guessColumns(fields, source.columns);
        setSelected(Object.fromEntries(fields.map((f) => [f.key, source.columns.some((c) => c.id === kept[f.key]) ? kept[f.key] : null])));
      })
      .catch((err: unknown) => !cancelled && setError(describeReservationError(err)));
    return () => {
      cancelled = true;
    };
  }, [sourceId, fields, initial]);

  const status = columns?.find((c) => c.id === selected.status);
  const choices = status?.type === "status" ? (status.options ?? []) : null;
  // 「ステータス」の列は、Notionにある選択肢からしか選べない
  const pick = (name: string) => (choices && !choices.includes(name) ? "" : name);

  async function submit() {
    const statusNames = status ? { booked: pick(names.booked).trim(), cancelled: pick(names.cancelled).trim() } : DEFAULT_NAMES;
    const problem = columnsProblem(fields, selected) ?? (!statusNames.booked || !statusNames.cancelled ? "予約した時と取り消した時に入れる言葉を決めてください" : undefined);
    if (problem) return setError(problem);
    setBusy(true);
    setError(null);
    try {
      await onSave({ sourceId, columns: selected, statusNames });
    } catch (err) {
      setError(describeReservationError(err));
      setBusy(false);
    }
  }

  const nameInput = (key: "booked" | "cancelled", label: string) =>
    choices ? (
      <Select label={label} value={pick(names[key])} onChange={(v) => setNames({ ...names, [key]: v })}>
        <option value="">選んでください</option>
        {choices.map((o) => <option key={o} value={o}>{o}</option>)}
      </Select>
    ) : (
      <label className="flex flex-col gap-2 text-[13px] font-medium text-[#5c5663]">
        {label}
        <input className="rounded-xl border border-[#dedbe3] bg-[#fbfafc] px-3 py-2.5 text-sm font-normal text-[#211d27]" maxLength={100} value={names[key]} onChange={(e) => setNames({ ...names, [key]: e.target.value })} />
      </label>
    );

  return (
    <div className="mt-4 flex flex-col gap-4">
      {!sources && !error && <Spinner label="Notionの表を読み込んでいます..." />}
      {sources?.length === 0 && (
        <Alert variant="warning">使える表がありません。「連携サービス」からNotionを連携し直し、Notionの画面で使う表を選んでください。</Alert>
      )}
      {sources && sources.length > 0 && (
        <Select
          label="使う表"
          value={sourceId}
          onChange={(id) => {
            setError(null);
            setColumns(null);
            setSourceId(id);
          }}
        >
          <option value="">選んでください</option>
          {sources.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </Select>
      )}
      {sourceId && !columns && !error && <Spinner label="表の列を読み込んでいます..." />}
      {columns && (
        <div className="grid gap-4 sm:grid-cols-2">
          {fields.map((field) => (
            <Select
              key={field.key}
              label={`${field.label}${field.required ? "" : "（任意）"}`}
              value={selected[field.key] ?? ""}
              onChange={(v) => setSelected({ ...selected, [field.key]: v || null })}
            >
              <option value="">{field.required ? "選んでください" : "使わない"}</option>
              {columns.filter((c) => field.types.includes(c.type)).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
          ))}
          {status && nameInput("booked", "予約した時に入れる言葉")}
          {status && nameInput("cancelled", "取り消した時に入れる言葉")}
        </div>
      )}
      {error && <Alert variant="error">{error}</Alert>}
      <div className="flex flex-wrap gap-3">
        {columns && <Button type="button" isLoading={busy} onClick={() => void submit()}>{submitLabel}</Button>}
        <Button type="button" variant="secondary" disabled={busy} onClick={onCancel}>やめる</Button>
      </div>
    </div>
  );
}
