import { useState } from "react";
import { Link } from "react-router-dom";
import { addSource, type AnswerOverview, type AnswerSourceConfig, describeAnswerError, removeSource, syncSources } from "../../api/ai-answer";
import { formatDateTimeJa } from "../../lib/format";
import { Alert } from "../ui/Alert";
import { Button } from "../ui/Button";
import { Card } from "../ui/Card";
import { Field } from "../ui/Field";
import { NotionSourceForm } from "./NotionSourceForm";

/** スプレッドシートとNotionの表の読み込み。 */
export function AnswerSourcesCard({ data, onChange }: { data: AnswerOverview; onChange: (next: AnswerOverview) => void }) {
  const [adding, setAdding] = useState<"sheet" | "notion" | null>(null);
  const [url, setUrl] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function run(action: () => Promise<AnswerOverview>) {
    setBusy(true);
    setError(null);
    try {
      onChange(await action());
      setAdding(null);
      setUrl("");
    } catch (err) {
      setError(describeAnswerError(err));
    } finally {
      setBusy(false);
    }
  }
  const add = (config: AnswerSourceConfig) => void run(() => addSource(config));

  return (
    <Card>
      <h2 className="text-base font-semibold text-[#28232e]">読み込む資料</h2>
      <p className="mt-2 text-sm leading-6 text-[#7c7683]">
        Googleスプレッドシート{data.notion && "とNotionの表"}を、{data.maxSources}つまで資料にできます。1行目を見出しにしてください。10分ごとに読み直します。
      </p>
      <div className="mt-4 flex flex-col gap-4">
        <Alert variant="warning">
          資料に書いたことは、質問したお客様に伝わることがあります。お客様の名前、電話番号、仕入れ値など、見せたくないことは入れないでください。
        </Alert>
        {data.sources.map((source) => (
          <div key={source.id} role="group" aria-label={source.name} className="rounded-xl border border-[#e6e3ea] p-4">
            <p className="break-all text-sm font-medium text-[#28232e]">{source.name}</p>
            <p className="mt-1 text-xs text-[#8a8490]">
              {source.kind === "sheet" ? "Googleスプレッドシート" : "Notion"}・{formatDateTimeJa(source.syncedAt)}に読み込みました
            </p>
            {source.error && <div className="mt-3"><Alert variant="warning">最新の内容を読み込めませんでした。前の内容で答えています。{source.error}</Alert></div>}
            <details className="mt-3 text-sm text-[#5d5765]">
              <summary className="cursor-pointer">AIに渡す内容を見る</summary>
              <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap break-all rounded-xl bg-[#f6f4f8] p-3 font-sans text-xs leading-5">{source.content}</pre>
            </details>
            <div className="mt-3 flex flex-wrap gap-3">
              {source.url && <a href={source.url} target="_blank" rel="noreferrer" className="self-center text-sm text-brand-700 underline">シートを開く</a>}
              <Button type="button" variant="ghost" disabled={busy} onClick={() => void run(() => removeSource(source.id))}>資料から外す</Button>
            </div>
          </div>
        ))}
        <p className="text-sm text-[#7c7683]">資料の合計：{data.chars.toLocaleString("ja-JP")}／{data.maxChars.toLocaleString("ja-JP")}文字</p>
        {adding === "sheet" && (
          <div className="flex flex-col gap-4 rounded-xl border border-[#e6e3ea] p-4">
            <ol className="list-decimal pl-5 text-sm leading-6 text-[#5d5765]">
              <li>資料にするシートを開き、右上の「共有」を押します。</li>
              <li>「一般的なアクセス」を「リンクを知っている全員」の「閲覧者」にします。</li>
              <li>画面の上のアドレスをコピーして、下に貼り付けます。</li>
            </ol>
            <p className="text-sm leading-6 text-[#5d5765]">リンクを知っている人は、ほかのシートも含めてファイル全体を見られます。資料だけのファイルを使ってください。</p>
            <Field label="スプレッドシートのリンク" type="url" value={url} placeholder="https://docs.google.com/spreadsheets/d/..." onChange={(e) => setUrl(e.target.value)} />
            <div className="flex flex-wrap gap-3">
              <Button type="button" isLoading={busy} disabled={!url.trim()} onClick={() => add({ kind: "sheet", url: url.trim() })}>このシートを読み込む</Button>
              <Button type="button" variant="secondary" disabled={busy} onClick={() => setAdding(null)}>やめる</Button>
            </div>
          </div>
        )}
        {adding === "notion" && <NotionSourceForm busy={busy} onAdd={add} onCancel={() => setAdding(null)} />}
        {error && <Alert variant="error">{error}</Alert>}
        {adding === null && (
          <div className="flex flex-wrap gap-3">
            {data.sources.length < data.maxSources && <Button type="button" variant="secondary" disabled={busy} onClick={() => setAdding("sheet")}>スプレッドシートを追加</Button>}
            {data.sources.length < data.maxSources && data.notion?.connected && <Button type="button" variant="secondary" disabled={busy} onClick={() => setAdding("notion")}>Notionの表を追加</Button>}
            {data.sources.length > 0 && <Button type="button" variant="ghost" isLoading={busy} onClick={() => void run(syncSources)}>今すぐ読み直す</Button>}
          </div>
        )}
        {data.notion && !data.notion.connected && (
          <p className="text-sm text-[#7c7683]">Notionの表を使うには、<Link to="/connections" className="underline">連携サービス</Link>でNotionを連携してください。</p>
        )}
      </div>
    </Card>
  );
}
