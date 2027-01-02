import { useState } from "react";
import type { ReactNode } from "react";
import type { LineOverview } from "../../api/line";
import { Button } from "../ui/Button";
import { LineKeyForm } from "./LineKeyForm";
import { LineStartGuide } from "./LineKeyGuide";

interface StepProps {
  number: number;
  title: string;
  state: "done" | "current" | "next";
  children?: ReactNode;
}

function Step({ number, title, state, children }: StepProps) {
  return (
    <li aria-current={state === "current" ? "step" : undefined}>
      <p className={`flex items-center gap-3 text-sm font-medium ${state === "next" ? "text-[#7c7683]" : "text-[#28232e]"}`}>
        <span
          className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs ${state === "next" ? "border border-[#d9d4de]" : "bg-brand-600 text-white"}`}
          aria-hidden="true"
        >
          {state === "done" ? "✓" : number}
        </span>
        {title}
        {state === "done" && <span className="sr-only">（完了）</span>}
      </p>
      {state === "current" && <div className="mt-3 flex flex-col gap-4">{children}</div>}
    </li>
  );
}

/** まだLINEをつないでいないお店への案内。1段ずつ出す（specs/line-easy-connect.md §1）。 */
export function LineSetupSteps({ line, onConnected }: { line: LineOverview; onConnected: (next: LineOverview) => void }) {
  const [started, setStarted] = useState(false);
  return (
    <ol aria-label="LINEをつなぐ手順" className="mt-5 flex flex-col gap-5">
      <Step number={1} title="LINEの管理画面で、Messaging APIを始める" state={started ? "done" : "current"}>
        <LineStartGuide />
        <div><Button onClick={() => setStarted(true)}>始めた・もう始めてある</Button></div>
      </Step>
      <Step number={2} title="2つの値を貼り付ける" state={started ? "current" : "next"}>
        <LineKeyForm line={line} onConnected={onConnected} onBack={() => setStarted(false)} backLabel="前に戻る" />
      </Step>
      <Step number={3} title="Webhookをオンにする" state="next" />
    </ol>
  );
}
