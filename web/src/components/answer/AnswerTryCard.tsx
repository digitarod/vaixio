import { type FormEvent, useState } from "react";
import { describeAnswerError, tryAnswer, type TryResult } from "../../api/ai-answer";
import { Alert } from "../ui/Alert";
import { Button } from "../ui/Button";
import { Card } from "../ui/Card";
import { Field } from "../ui/Field";

/** LINEに送らずに、答えを確かめる。 */
export function AnswerTryCard({ unsaved, onTried }: { unsaved: boolean; onTried: () => void }) {
  const [question, setQuestion] = useState("");
  const [result, setResult] = useState<TryResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      setResult(await tryAnswer(question.trim()));
      onTried();
    } catch (err) {
      setError(describeAnswerError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <h2 className="text-base font-semibold text-[#28232e]">試す</h2>
      <p className="mt-2 text-sm leading-6 text-[#7c7683]">お客様には送らずに、AIの答えを確かめられます。使った回数に数えます。</p>
      <form onSubmit={(e) => void submit(e)} className="mt-4 flex flex-col gap-4">
        {unsaved && <Alert variant="warning">保存していない変更は、答えに入りません。</Alert>}
        <Field label="お客様からの質問" maxLength={500} value={question} placeholder="車で行けますか？" onChange={(e) => setQuestion(e.target.value)} />
        <div>
          <Button type="submit" isLoading={busy} disabled={!question.trim()}>答えを見る</Button>
        </div>
      </form>
      {error && <div className="mt-4"><Alert variant="error">{error}</Alert></div>}
      {result && (
        <div role="status" className="mt-4 rounded-xl border border-[#e6e3ea] bg-[#fbfafc] p-4">
          <p className="text-xs text-[#8a8490]">{result.kindText}</p>
          <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-6 text-[#211d27]">{result.message ?? "（返事をしません）"}</p>
        </div>
      )}
    </Card>
  );
}
