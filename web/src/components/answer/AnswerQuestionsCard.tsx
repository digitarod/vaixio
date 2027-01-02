import type { AnswerOverview } from "../../api/ai-answer";
import { formatDateTimeJa } from "../../lib/format";
import { Button } from "../ui/Button";
import { Card } from "../ui/Card";

interface Props {
  questions: AnswerOverview["questions"];
  busy: boolean;
  /** 質問と答えの欄に移して、答えを書けるようにする */
  onWrite: (question: string) => void;
  onRemove: (id: string) => void;
}

/** スタッフに引き継いだ質問。答えを書き足すと、次からAIが答えられる。 */
export function AnswerQuestionsCard({ questions, busy, onWrite, onRemove }: Props) {
  return (
    <Card>
      <h2 className="text-base font-semibold text-[#28232e]">答えられなかった質問</h2>
      <p className="mt-2 text-sm leading-6 text-[#7c7683]">スタッフに引き継いだ質問です。答えを書いて保存すると、次からAIが答えます。30日で消えます。</p>
      {questions.length === 0 ? (
        <p className="mt-4 text-sm text-[#8a8490]">まだありません。</p>
      ) : (
        <ul className="mt-4 flex flex-col divide-y divide-[#eeebf1]">
          {questions.map((item) => (
            <li key={item.id} className="py-3">
              <p className="whitespace-pre-wrap break-words text-sm leading-6 text-[#211d27]">{item.question}</p>
              <p className="mt-1 text-xs text-[#8a8490]">{formatDateTimeJa(item.createdAt)}</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <Button type="button" variant="secondary" disabled={busy} onClick={() => onWrite(item.question)}>答えを書く</Button>
                <Button type="button" variant="ghost" disabled={busy} onClick={() => onRemove(item.id)}>一覧から消す</Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
