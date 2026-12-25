import { useCallback, useEffect, useState } from "react";
import { callTool, describeToolError, type ScheduledPost } from "../../api/tools";
import { formatDateTimeJa } from "../../lib/format";
import { Alert } from "../ui/Alert";
import { Badge } from "../ui/Badge";
import { Button } from "../ui/Button";
import { Spinner } from "../ui/Spinner";
import { uploadedVideoName } from "./tiktok-post";

const STATUS_BADGE: Record<ScheduledPost["status"], { label: string; tone: "green" | "red" | "slate" | "amber" }> = {
  pending: { label: "予約中", tone: "amber" },
  published: { label: "実行済み", tone: "green" },
  failed: { label: "失敗", tone: "red" },
  cancelled: { label: "取消済み", tone: "slate" },
};

function describe(post: ScheduledPost): string {
  const url = typeof post.args.video_url === "string" ? post.args.video_url : "";
  const file = uploadedVideoName(url) ?? url.split("/").pop() ?? url;
  const mode = post.args.mode === "direct" ? "直接投稿" : "下書き";
  return post.tool_name === "tiktok.post.create" ? `TikTok ${mode}: ${file}` : post.tool_name;
}

/** vaixio.post.schedule.list の一覧と、予約中のものの取り消し。 */
export function ScheduledPostsList({ reloadKey }: { reloadKey: number }) {
  const [posts, setPosts] = useState<ScheduledPost[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const data = await callTool<{ scheduled_posts: ScheduledPost[] }>("vaixio.post.schedule.list");
      setPosts(data.scheduled_posts);
      setError(null);
    } catch (err) {
      setError(describeToolError(err));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, reloadKey]);

  async function cancel(id: string) {
    setCancelling(id);
    try {
      await callTool("vaixio.post.schedule.cancel", { id });
      await load();
    } catch (err) {
      setError(describeToolError(err));
    } finally {
      setCancelling(null);
    }
  }

  if (error) return <Alert variant="error">{error}</Alert>;
  if (posts === null) return <Spinner label="予約一覧を読み込んでいます..." />;
  if (posts.length === 0) return <p className="text-sm text-[#7c7683]">予約はまだありません。</p>;

  return (
    <ul className="divide-y divide-[#efecf2] rounded-2xl border border-[#e6e3ea] bg-white" aria-label="予約一覧">
      {posts.map((post) => (
        <li key={post.id} className="flex flex-col gap-2 px-5 py-4 sm:flex-row sm:items-center sm:gap-4">
          <span className="w-36 shrink-0 font-mono text-xs text-[#3d3844]">{formatDateTimeJa(post.scheduled_at)}</span>
          <span className="min-w-0 flex-1 break-all text-sm text-[#211d27]">
            {describe(post)}
            {post.error_message && <span className="mt-1 block text-xs text-red-600">{post.error_message}</span>}
          </span>
          <Badge tone={STATUS_BADGE[post.status].tone}>{STATUS_BADGE[post.status].label}</Badge>
          {post.status === "pending" && (
            <Button variant="ghost" isLoading={cancelling === post.id} onClick={() => cancel(post.id)}>取り消す</Button>
          )}
        </li>
      ))}
    </ul>
  );
}
