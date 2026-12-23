import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { callTool, type CreatorInfo, describeToolError, fetchAvailableTools } from "../api/tools";
import { PageHeader } from "../components/layout/PageHeader";
import { ScheduledPostsList } from "../components/post/ScheduledPostsList";
import { TikTokPostForm } from "../components/post/TikTokPostForm";
import { Alert } from "../components/ui/Alert";
import { Spinner } from "../components/ui/Spinner";

type State =
  | { kind: "loading" }
  | { kind: "disabled" }
  | { kind: "error"; message: string }
  | { kind: "ready"; creator: CreatorInfo; canSchedule: boolean };

/** TikTokへの投稿・予約投稿の画面。仕様: specs/dashboard-post.md */
export function PostPage() {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const { tools } = await fetchAvailableTools();
        if (!tools.includes("tiktok.post.create") || !tools.includes("tiktok.creator.info")) {
          if (!cancelled) setState({ kind: "disabled" });
          return;
        }
        const creator = await callTool<CreatorInfo>("tiktok.creator.info");
        if (!cancelled) setState({ kind: "ready", creator, canSchedule: tools.includes("vaixio.post.schedule") && tools.includes("vaixio.post.schedule.list") });
      } catch (err) {
        if (!cancelled) setState({ kind: "error", message: describeToolError(err) });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <section className="console-enter">
      <PageHeader
        eyebrow="PUBLISH / 02"
        title="投稿"
        description="TikTokへ動画を投稿します。日時を指定すると、その時刻にサーバーが自動で実行します。"
      />
      {state.kind === "loading" && <Spinner label="投稿先のアカウントを確認しています..." />}
      {state.kind === "disabled" && <Alert variant="warning">この契約では投稿機能が有効になっていません。担当者にお問い合わせください。</Alert>}
      {state.kind === "error" && (
        <div className="flex flex-col gap-3">
          <Alert variant="error">{state.message}</Alert>
          <p className="text-sm text-[#7c7683]">
            TikTokが未連携の場合は <Link to="/connections" className="text-brand-700 underline">連携サービス</Link> から連携してください。
          </p>
        </div>
      )}
      {state.kind === "ready" && (
        <div className="flex flex-col gap-8">
          <div className="flex items-center gap-3" aria-label="投稿先アカウント">
            {state.creator.creatorAvatarUrl && (
              <img src={state.creator.creatorAvatarUrl} alt="" className="h-11 w-11 rounded-full border border-[#e6e3eb] object-cover" />
            )}
            <div>
              <p className="text-xs text-[#9a949f]">投稿先のTikTokアカウント</p>
              <p className="text-sm font-medium text-[#211d27]">
                {state.creator.creatorNickname ?? "連携済みアカウント"}
                {state.creator.creatorUsername && <span className="ml-1.5 font-normal text-[#7c7683]">@{state.creator.creatorUsername}</span>}
              </p>
            </div>
          </div>
          <TikTokPostForm
            accountName={state.creator.creatorNickname ?? state.creator.creatorUsername ?? "連携済みアカウント"}
            creator={state.creator}
            allowSchedule={state.canSchedule}
            onScheduled={() => setReloadKey((k) => k + 1)}
          />
          {state.canSchedule && (
            <div>
              <h2 className="mb-3 text-base font-semibold text-[#28232e]">予約一覧</h2>
              <ScheduledPostsList reloadKey={reloadKey} />
            </div>
          )}
        </div>
      )}
    </section>
  );
}
