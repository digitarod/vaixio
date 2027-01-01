import type { LineDraft, LineDraftResult, LineDraftStatus } from "../../core/db/repositories/line-post-drafts.js";
import type { LineInboundConfig, ToolInvocationResult } from "../../core/domain/schemas.js";

/**
 * 確定した下書きを各投稿先へ投稿する（specs/line-image-crosspost.md §5・§7・§10）。
 * 実行は必ず callTool（= Router.handleToolCall）経由。許可リスト・入力検証・監査ログはMCP/RESTと同じ。
 * 部分失敗でも自動リトライはしない（二重投稿を避ける）。
 */
export type CallTool = (toolName: string, args: Record<string, unknown>) => Promise<ToolInvocationResult>;

/** url は公開された投稿のページ。取れなかった時は無い。 */
export interface PublishResult extends LineDraftResult {
  url?: string;
}

export interface PublishOutcome {
  status: Extract<LineDraftStatus, "posted" | "partially_failed" | "failed">;
  results: PublishResult[];
}

/** 画面からの写真投稿（specs/dashboard-photo-post.md）とも共用する。 */
export interface PublishInput {
  caption: LineDraft["caption"];
  media: Array<{ url: string }>;
}

export async function publishDraft(
  draft: PublishInput,
  config: Pick<LineInboundConfig, "targets" | "google_business_profile">,
  callTool: CallTool,
): Promise<PublishOutcome> {
  const caption = draft.caption ?? "";
  const urls = draft.media.map((m) => m.url);
  const main: PublishResult[] = [];
  const extra: PublishResult[] = [];

  if (config.targets.includes("instagram")) {
    const result = await callTool("instagram.post.create", {
      caption,
      media: urls.map((url) => ({ url, type: "image" })),
    });
    main.push(toResult("instagram", result, "media_id", "permalink"));
  }

  const gbp = config.google_business_profile;
  if (config.targets.includes("google_business_profile") && gbp) {
    const location = { account_id: gbp.account_id, location_id: gbp.location_id };
    let photoUrls = urls;
    if (caption !== "") {
      const result = await callTool("google_business_profile.post.create", { ...location, summary: caption, photo_url: urls[0] });
      main.push(toResult("google_business_profile", result, "post_name", "search_url"));
      photoUrls = urls.slice(1);
    }
    if (photoUrls.length > 0) {
      const photos = await addPhotos(photoUrls, location, callTool);
      // 投稿文が無い時は写真追加がGBPへの唯一の発信なので、成否の判定に含める（§5）。
      (caption === "" ? main : extra).push(photos);
    }
  }

  const okCount = main.filter((r) => r.ok).length;
  const status = okCount === main.length ? "posted" : okCount === 0 ? "failed" : "partially_failed";
  return { status, results: [...main, ...extra] };
}

async function addPhotos(
  urls: string[],
  location: { account_id: string; location_id: string },
  callTool: CallTool,
): Promise<LineDraftResult> {
  let added = 0;
  let lastError: { code: string; message: string } | undefined;
  for (const url of urls) {
    const result = await callTool("google_business_profile.photo.add", { ...location, photo_url: url });
    if (result.ok) added += 1;
    else lastError = { code: result.error.code, message: result.error.message };
  }
  if (!lastError) return { target: "google_business_profile_photos", ok: true, message: `${added}枚をGoogleマップのお店の「写真」に追加しました` };
  return {
    target: "google_business_profile_photos",
    ok: false,
    error_code: lastError.code,
    message: `${urls.length}枚中${urls.length - added}枚の追加に失敗: ${lastError.message}`,
  };
}

function toResult(target: string, result: ToolInvocationResult, idKey: string, urlKey: string): PublishResult {
  if (result.ok) {
    const url = stringField(result.data, urlKey);
    return { target, ok: true, id: stringField(result.data, idKey), ...(url?.startsWith("https://") ? { url } : {}) };
  }
  return { target, ok: false, error_code: result.error.code, message: result.error.message };
}

function stringField(data: unknown, key: string): string | undefined {
  if (typeof data !== "object" || data === null) return undefined;
  const value = (data as Record<string, unknown>)[key];
  return typeof value === "string" ? value : undefined;
}
