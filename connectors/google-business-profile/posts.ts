import { z } from "zod";
import type { ToolInvocationResult } from "../../core/domain/schemas.js";
import type { ConnectorContext } from "../../core/ports/connector.js";
import { requireConnectedToken, resolveFreshAccessToken } from "./token.js";

/**
 * GBPへの投稿（ローカル投稿）と写真追加（specs/line-image-crosspost.md §5・§11）。
 * どちらもレガシーのMy Business API v4。画像は公開URL（sourceUrl）でGoogleが取りに来る。
 */
const LEGACY_MYBUSINESS_BASE = "https://mybusiness.googleapis.com/v4";

export const PostCreateArgs = z.object({
  account_id: z.string().regex(/^[0-9]+$/),
  location_id: z.string().regex(/^[0-9]+$/),
  summary: z.string().min(1).max(1500),
  photo_url: z.string().url().optional(),
});

export const PhotoAddArgs = z.object({
  account_id: z.string().regex(/^[0-9]+$/),
  location_id: z.string().regex(/^[0-9]+$/),
  photo_url: z.string().url(),
});

const LocalPostResponse = z.object({
  name: z.string(),
  state: z.string().optional(),
  searchUrl: z.string().optional(),
});

const MediaItemResponse = z.object({
  name: z.string(),
  googleUrl: z.string().optional(),
});

export async function createLocalPost(
  args: z.infer<typeof PostCreateArgs>,
  ctx: ConnectorContext,
): Promise<ToolInvocationResult> {
  const notConnected = await requireConnectedToken(ctx.customer);
  if (notConnected) return notConnected;

  const body: Record<string, unknown> = { languageCode: "ja", summary: args.summary, topicType: "STANDARD" };
  if (args.photo_url) body.media = [{ mediaFormat: "PHOTO", sourceUrl: args.photo_url }];

  if (ctx.dryRun) return { ok: true, data: { dry_run: true, would_post: body } };

  const created = LocalPostResponse.parse(
    await gbpPost(`${locationPath(args)}/localPosts`, body, ctx.customer),
  );
  return { ok: true, data: { post_name: created.name, state: created.state, search_url: created.searchUrl } };
}

export async function addPhoto(args: z.infer<typeof PhotoAddArgs>, ctx: ConnectorContext): Promise<ToolInvocationResult> {
  const notConnected = await requireConnectedToken(ctx.customer);
  if (notConnected) return notConnected;

  const body = { mediaFormat: "PHOTO", locationAssociation: { category: "ADDITIONAL" }, sourceUrl: args.photo_url };
  if (ctx.dryRun) return { ok: true, data: { dry_run: true, would_add: body } };

  const created = MediaItemResponse.parse(await gbpPost(`${locationPath(args)}/media`, body, ctx.customer));
  return { ok: true, data: { media_name: created.name, google_url: created.googleUrl } };
}

function locationPath(args: { account_id: string; location_id: string }): string {
  return `${LEGACY_MYBUSINESS_BASE}/accounts/${args.account_id}/locations/${args.location_id}`;
}

async function gbpPost(url: string, body: unknown, customer: string): Promise<unknown> {
  const accessToken = await resolveFreshAccessToken(customer);
  if (typeof accessToken !== "string") throw toolErrorOf(accessToken);

  const res = await fetch(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw Object.assign(new Error(`google business profile api error (${res.status}): ${JSON.stringify(json)}`), {
      status: res.status,
    });
  }
  return json;
}

/** トークン更新失敗の ToolError を、router の classifyError がそのまま通す形で投げる。 */
function toolErrorOf(result: ToolInvocationResult): unknown {
  return result.ok ? new Error("unexpected token result") : result.error;
}
