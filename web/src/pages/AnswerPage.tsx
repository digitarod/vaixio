import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { type AnswerOptions, type AnswerOverview, describeAnswerError, fetchAnswer, removeQuestion, resumeAnswers, saveAnswer } from "../api/ai-answer";
import { AnswerQaCard } from "../components/answer/AnswerQaCard";
import { AnswerQuestionsCard } from "../components/answer/AnswerQuestionsCard";
import { AnswerSourcesCard } from "../components/answer/AnswerSourcesCard";
import { AnswerStatusCard } from "../components/answer/AnswerStatusCard";
import { AnswerTryCard } from "../components/answer/AnswerTryCard";
import { PageHeader } from "../components/layout/PageHeader";
import { Alert } from "../components/ui/Alert";
import { Button } from "../components/ui/Button";
import { Spinner } from "../components/ui/Spinner";

/** AIの自動応答の設定。仕様: specs/line-ai-answer.md §12 */
export function AnswerPage() {
  const [data, setData] = useState<AnswerOverview | null>(null);
  const [options, setOptions] = useState<AnswerOptions | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** 押したボタンの近くに結果を出す */
  const [place, setPlace] = useState<"status" | "form" | "list">("form");
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const form = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    fetchAnswer()
      .then((next) => {
        if (cancelled) return;
        setData(next);
        setOptions(next.options);
      })
      .catch((err: unknown) => !cancelled && setError(describeAnswerError(err)));
    return () => {
      cancelled = true;
    };
  }, []);

  async function run(at: typeof place, action: () => Promise<AnswerOverview>): Promise<AnswerOverview | null> {
    setPlace(at);
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      const next = await action();
      setData(next);
      return next;
    } catch (err) {
      setError(describeAnswerError(err));
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function save(at: typeof place, enabled: boolean, next: AnswerOptions, forwardingChecked = false) {
    // 何も書いていない欄は、保存する時に取り除く
    const qa = next.qa.map((item) => ({ question: item.question.trim(), answer: item.answer.trim() })).filter((item) => item.question || item.answer);
    if (qa.some((item) => !item.question || !item.answer)) {
      setPlace(at);
      setSaved(false);
      return setError("質問と答えの両方を入力してください");
    }
    const result = await run(at, () => saveAnswer(enabled, { ...next, qa }, forwardingChecked));
    if (!result) return;
    setOptions(result.options);
    setSaved(true);
  }

  function edit(next: AnswerOptions) {
    setOptions(next);
    setSaved(false);
  }

  const unsaved = data !== null && JSON.stringify(options) !== JSON.stringify(data.options);

  return (
    <section className="console-enter">
      <Link to="/chat" className="mb-5 inline-block text-sm text-brand-700 underline">チャット設定に戻る</Link>
      <PageHeader eyebrow="CHAT / AI ANSWER" title="AIの自動応答" description="LINEに届いた質問に、お店の資料をもとにAIが答えます。" />
      {!data || !options ? (
        error ? <Alert variant="error">{error}</Alert> : <Spinner label="自動応答の設定を読み込んでいます..." />
      ) : (
        <div className="flex max-w-3xl flex-col gap-6">
          <AnswerStatusCard
            data={data}
            busy={busy}
            error={place === "status" ? error : null}
            // 止める時は、保存していない入力を巻き込まない
            onToggle={(checked) => void (data.enabled ? run("status", () => saveAnswer(false, data.options, false)) : save("status", true, options, checked))}
            onResume={() => void run("status", resumeAnswers)}
          />
          <div ref={form}><AnswerQaCard options={options} onChange={edit} /></div>
          {error && place === "form" && <Alert variant="error">{error}</Alert>}
          {saved && place === "form" && <Alert variant="info">保存しました。</Alert>}
          <div>
            <Button type="button" isLoading={busy} onClick={() => void save("form", data.enabled, options)}>設定を保存</Button>
          </div>
          <AnswerSourcesCard data={data} onChange={setData} />
          <AnswerTryCard unsaved={unsaved} onTried={() => void fetchAnswer().then(setData).catch(() => undefined)} />
          {error && place === "list" && <Alert variant="error">{error}</Alert>}
          <AnswerQuestionsCard
            questions={data.questions}
            busy={busy}
            onWrite={(question) => {
              edit({ ...options, qa: [...options.qa, { question: question.slice(0, 200), answer: "" }] });
              form.current?.scrollIntoView({ behavior: "smooth", block: "end" });
            }}
            onRemove={(id) => void run("list", () => removeQuestion(id))}
          />
        </div>
      )}
    </section>
  );
}
