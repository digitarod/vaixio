import type { PhotoPostOutcome, PhotoPostResult } from "../../api/photos";
import { Alert } from "../ui/Alert";
import { failureReason, TARGET_LABELS } from "./photo-post";

function describe(result: PhotoPostResult): string {
  if (result.ok) return result.message ?? "投稿しました";
  return `失敗しました。${failureReason(result)}`;
}

/** 投稿先ごとの結果。 */
export function PhotoResults({ outcome }: { outcome: PhotoPostOutcome }) {
  const failed = outcome.results.some((r) => !r.ok);
  return (
    <Alert variant={!failed ? "info" : outcome.status === "failed" ? "error" : "warning"}>
      <ul aria-label="投稿の結果" className="flex flex-col gap-1.5">
        {outcome.results.map((result) => (
          <li key={result.target}>{TARGET_LABELS[result.target]}: {describe(result)}</li>
        ))}
      </ul>
      {outcome.status === "partially_failed" && <p className="mt-2">もう一度投稿すると、失敗した投稿先だけに送ります。</p>}
    </Alert>
  );
}
