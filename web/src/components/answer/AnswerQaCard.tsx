import { useId } from "react";
import type { AnswerOptions } from "../../api/ai-answer";
import { Button } from "../ui/Button";
import { Card } from "../ui/Card";
import { Field } from "../ui/Field";

const MAX_QA = 50;

function TextArea({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const id = useId();
  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={id} className="text-[13px] font-medium text-[#5c5663]">{label}</label>
      <textarea id={id} rows={2} maxLength={1000} className="rounded-xl border border-[#dedbe3] bg-[#fbfafc] px-3.5 py-3 text-sm text-[#211d27]" value={value} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

/** 画面に直接書く質問と答え、答え方。 */
export function AnswerQaCard({ options, onChange }: { options: AnswerOptions; onChange: (next: AnswerOptions) => void }) {
  const toneId = useId();
  const { qa } = options;
  const edit = (index: number, patch: Partial<(typeof qa)[number]>) => onChange({ ...options, qa: qa.map((item, i) => (i === index ? { ...item, ...patch } : item)) });
  return (
    <Card>
      <h2 className="text-base font-semibold text-[#28232e]">質問と答え</h2>
      <p className="mt-2 text-sm leading-6 text-[#7c7683]">よく聞かれることを書いてください。言い回しが違っても、AIが意味をくんで答えます。</p>
      <ul className="mt-4 flex flex-col gap-4">
        {qa.map((item, index) => (
          <li key={index} aria-label={`質問${index + 1}`} className="flex flex-col gap-3 rounded-xl border border-[#e6e3ea] p-4">
            <Field label="質問" maxLength={200} value={item.question} placeholder="駐車場はありますか？" onChange={(e) => edit(index, { question: e.target.value })} />
            <TextArea label="答え" value={item.answer} onChange={(answer) => edit(index, { answer })} />
            <div>
              <Button type="button" variant="ghost" onClick={() => onChange({ ...options, qa: qa.filter((_, i) => i !== index) })}>削除</Button>
            </div>
          </li>
        ))}
      </ul>
      {qa.length < MAX_QA && (
        <Button type="button" variant="secondary" className="mt-4" onClick={() => onChange({ ...options, qa: [...qa, { question: "", answer: "" }] })}>質問を追加</Button>
      )}
      <div className="mt-6 flex flex-col gap-4">
        <div className="flex flex-col gap-2">
          <label htmlFor={toneId} className="text-[13px] font-medium text-[#5c5663]">文章の雰囲気</label>
          <select id={toneId} className="w-full rounded-xl border border-[#dedbe3] bg-[#fbfafc] px-3 py-2.5 text-sm text-[#211d27]" value={options.tone} onChange={(e) => onChange({ ...options, tone: e.target.value as AnswerOptions["tone"] })}>
            <option value="polite">ていねい</option>
            <option value="friendly">親しみやすい</option>
          </select>
        </div>
        <label className="flex cursor-pointer items-start gap-3 text-sm leading-6 text-[#5d5765]">
          <input type="checkbox" className="mt-1 h-4 w-4 accent-brand-600" checked={options.notifyStaff} onChange={(e) => onChange({ ...options, notifyStaff: e.target.checked })} />
          答えられない質問が届いたら、スタッフのLINEに知らせる（1日10件まで）
        </label>
      </div>
    </Card>
  );
}
