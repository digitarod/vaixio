import express, { type Express, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { getOAuthToken } from "../../core/auth-vault/token-store.js";
import { findCustomerById } from "../../core/db/repositories/customers.js";
import { LineCrosspostTarget } from "../../core/domain/schemas.js";
import { sniffImage } from "../../core/media/image-info.js";
import { isValidMediaId, publicMediaUrl, readMedia, saveMedia, setMediaExpiry } from "../../core/media/media-store.js";
import type { Router } from "../../core/router/index.js";
import { log } from "../../core/telemetry/logger.js";
import { generateTraceId } from "../../core/telemetry/trace.js";
import { publishDraft } from "../webhooks/line-publish.js";
import { TARGET_TOOLS } from "./line-service.js";
import { type AuthedRequest, requireAuth } from "./session.js";

/** 画面からの写真投稿（specs/dashboard-photo-post.md）。対象は常にログイン中の顧客。 */
const LOCATION_TOOL = "google_business_profile.location.list";
const RETENTION_MS = 24 * 60 * 60 * 1000;
const CAPTION_MAX: Record<LineCrosspostTarget, number> = { instagram: 2200, google_business_profile: 1500 };

const NumericId = z.string().regex(/^[0-9]+$/);
const PostBody = z.object({
  photo_ids: z.array(z.string().refine(isValidMediaId)).min(1).max(10),
  caption: z.string().trim(),
  targets: z.array(LineCrosspostTarget).min(1).transform((targets) => [...new Set(targets)]),
  google_location: z.object({ account_id: NumericId, location_id: NumericId }).optional(),
  dry_run: z.boolean(),
});

class PhotoError extends Error {
  constructor(readonly status: number, readonly code: string, message?: string) {
    super(message ?? code);
  }
}
const invalid = (message: string) => new PhotoError(400, "INVALID_INPUT", message);

interface Context {
  slug: string;
  targets: LineCrosspostTarget[];
}

type SlugResolver = (customerId: string) => Promise<string | undefined>;
const defaultResolver: SlugResolver = async (customerId) => (await findCustomerById(customerId))?.slug;

export function mountDashboardPhotos(app: Express, router: Router, resolveSlug: SlugResolver = defaultResolver): void {
  const contextOf = async (req: Request): Promise<Context> => {
    const slug = await resolveSlug((req as AuthedRequest).dashboardUser.customerId);
    if (!slug) throw new PhotoError(403, "NOT_ALLOWED");
    const allowed = new Set((await router.getCatalogFor(slug)).map((entry) => entry.definition.name));
    const needed = { ...TARGET_TOOLS, google_business_profile: [...TARGET_TOOLS.google_business_profile, LOCATION_TOOL] };
    return { slug, targets: LineCrosspostTarget.options.filter((target) => needed[target].every((tool) => allowed.has(tool))) };
  };
  const route =
    (handler: (ctx: Context, req: Request, res: Response) => Promise<void>) =>
    async (req: Request, res: Response): Promise<void> => {
      try {
        await handler(await contextOf(req), req, res);
      } catch (err) {
        await sendError(err, res);
      }
    };

  app.get(
    "/dashboard-api/photo-post/options",
    requireAuth,
    route(async ({ slug, targets }, _req, res) => {
      const options = targets.map(async (target) => {
        const token = await getOAuthToken(slug, target);
        return { target, connected: token !== undefined, accountName: token?.accountName ?? null };
      });
      res.json({ targets: await Promise.all(options) });
    }),
  );

  app.get(
    "/dashboard-api/photo-post/locations",
    requireAuth,
    route(async ({ slug, targets }, _req, res) => {
      if (!targets.includes("google_business_profile")) throw new PhotoError(403, "NOT_ALLOWED");
      const result = await router.handleToolCall({ toolName: LOCATION_TOOL, args: {}, customer: slug, traceId: generateTraceId() });
      if (!result.ok) throw new PhotoError(result.error.code === "AUTH_EXPIRED" ? 409 : 503, result.error.code);
      res.json(result.data);
    }),
  );

  app.post(
    "/dashboard-api/photos",
    requireAuth,
    express.raw({ type: "image/jpeg", limit: "10mb" }),
    route(async ({ slug, targets }, req, res) => {
      if (targets.length === 0) throw new PhotoError(403, "NOT_ALLOWED");
      const bytes: unknown = req.body;
      const info = Buffer.isBuffer(bytes) ? sniffImage(bytes) : undefined;
      if (!Buffer.isBuffer(bytes) || info?.contentType !== "image/jpeg") throw invalid("写真を読み取れませんでした。JPEGの写真を選んでください");
      const { mediaId } = await saveMedia({ customer: slug, bytes, contentType: info.contentType, ttlMs: RETENTION_MS });
      res.status(201).json({ id: mediaId, width: info.width, height: info.height });
    }),
  );
  // express.raw の上限超過はハンドラーに入る前に起きるので、ここで変換する。
  app.use("/dashboard-api/photos", (err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if ((err as { type?: string }).type !== "entity.too.large") return next(err);
    res.status(413).json({ error: "PHOTO_TOO_LARGE" });
  });

  app.post(
    "/dashboard-api/photo-post",
    requireAuth,
    route(async ({ slug, targets }, req, res) => {
      const parsed = PostBody.safeParse(req.body);
      if (!parsed.success) throw invalid("写真・投稿先・投稿文を確認してください");
      const body = parsed.data;
      if (body.targets.some((target) => !targets.includes(target))) throw new PhotoError(403, "NOT_ALLOWED");
      if (body.targets.includes("google_business_profile") && !body.google_location) throw invalid("Googleの店舗を選んでください");
      const max = Math.min(...body.targets.map((target) => CAPTION_MAX[target]));
      if (body.caption.length > max) throw invalid(`投稿文は${max}文字までにしてください`);
      for (const id of body.photo_ids) {
        // 他のお店の写真も「見つからない」と同じ扱いにし、存在を知らせない。
        if ((await readMedia(id))?.meta.customer !== slug) throw invalid("写真の保存期限が切れました。もう一度選んでください");
      }

      const traceId = generateTraceId();
      const outcome = await publishDraft(
        { caption: body.caption, media: body.photo_ids.map((id) => ({ url: publicMediaUrl(id) })) },
        { targets: body.targets, google_business_profile: body.google_location },
        (toolName, args) =>
          router.handleToolCall({
            toolName,
            args: { ...args, dry_run: body.dry_run },
            customer: slug,
            traceId,
            // 顧客の confirm_policy によっては引数の dry_run が見られないため、確認では必ず試し実行にする。
            ...(body.dry_run ? { forceDryRun: true } : {}),
          }),
      );
      if (!body.dry_run) {
        const expiresAt = new Date(Date.now() + RETENTION_MS);
        await Promise.all(body.photo_ids.map((id) => setMediaExpiry(id, expiresAt)));
      }
      res.setHeader("X-Trace-Id", traceId);
      res.json(outcome);
    }),
  );
}

async function sendError(err: unknown, res: Response): Promise<void> {
  if (err instanceof PhotoError) {
    res.status(err.status).json({ error: err.code, ...(err.message === err.code ? {} : { message: err.message }) });
    return;
  }
  await log({
    trace_id: generateTraceId(),
    phase: "dashboard_photo_failed",
    error_code: "UNKNOWN",
    message: err instanceof Error ? err.message : String(err),
  });
  res.status(500).json({ error: "UNKNOWN_ERROR" });
}
