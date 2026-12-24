import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { callTool, type CreatorInfo, describeToolError } from "../../api/tools";
import { Alert } from "../ui/Alert";
import { Spinner } from "../ui/Spinner";
import { ScheduledPostsList } from "./ScheduledPostsList";
import { TikTokPostForm } from "./TikTokPostForm";

type State = { kind: "loading" } | { kind: "error"; message: string } | { kind: "ready"; creator: CreatorInfo };

/** TikTokへの投稿・予約投稿。仕様: specs/dashboard-post.md */
export function TikTokPanel({ canSchedule }: { canSchedule: boolean }) {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    callTool<CreatorInfo>("tiktok.creator.info")
      .then((creator) => {
        if (!cancelled) setState({ kind: "ready", creator });
      })
      .catch((err: unknown) => {
        if (!cancelled) setState({ kind: "error", message: describeToolError(err) });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (state.kind === "loading") return <Spinner label="投稿先のアカウントを確認しています..." />;
  if (state.kind === "error") {
    return (
      <div className="flex flex-col gap-3">
        <Alert variant="error">{state.message}</Alert>
        <p className="text-sm text-[#7c7683]">
          TikTokが未連携の場合は <Link to="/connections" className="text-brand-700 underline">連携サービス</Link> から連携してください。
        </p>
      </div>
    );
  }
  const { creator } = state;
  return (
    <div className="flex flex-col gap-8">
      <div className="flex items-center gap-3" aria-label="投稿先アカウント">
        {creator.creatorAvatarUrl && (
          <img src={creator.creatorAvatarUrl} alt="" className="h-11 w-11 rounded-full border border-[#e6e3eb] object-cover" />
        )}
        <div>
          <p className="text-xs text-[#9a949f]">投稿先のTikTokアカウント</p>
          <p className="text-sm font-medium text-[#211d27]">
            {creator.creatorNickname ?? "連携済みアカウント"}
            {creator.creatorUsername && <span className="ml-1.5 font-normal text-[#7c7683]">@{creator.creatorUsername}</span>}
          </p>
        </div>
      </div>
      <TikTokPostForm
        accountName={creator.creatorNickname ?? creator.creatorUsername ?? "連携済みアカウント"}
        creator={creator}
        allowSchedule={canSchedule}
        onScheduled={() => setReloadKey((k) => k + 1)}
      />
      {canSchedule && (
        <div>
          <h2 className="mb-3 text-base font-semibold text-[#28232e]">予約一覧</h2>
          <ScheduledPostsList reloadKey={reloadKey} />
        </div>
      )}
    </div>
  );
}
