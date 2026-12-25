import express, { type Express, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { findCustomerById } from "../../core/db/repositories/customers.js";
import type { Router } from "../../core/router/index.js";
import { log } from "../../core/telemetry/logger.js";
import { generateTraceId } from "../../core/telemetry/trace.js";
import { appendVideo, createVideo, VIDEO_MAX_BYTES, videoBaseUrl, VideoError, type VideoErrorCode } from "../media/video-store.js";
import { type AuthedRequest, requireAuth } from "./session.js";

/** 画面で選んだ動画の受け取り（specs/dashboard-post.md「動画ファイルの選択」）。対象は常にログイン中の顧客。 */
const ERROR_STATUS: Record<VideoErrorCode, number> = {
  VIDEO_TOO_LARGE: 413,
  VIDEO_STORAGE_FULL: 409,
  VIDEO_UNSUPPORTED: 400,
  VIDEO_OFFSET_MISMATCH: 409,
  NOT_FOUND: 404,
};

const CreateBody = z.object({ name: z.string().trim().min(1).max(200), size: z.number().int().positive() });
const Offset = z.coerce.number().int().min(0);

type SlugResolver = (customerId: string) => Promise<string | undefined>;
const defaultResolver: SlugResolver = async (customerId) => (await findCustomerById(customerId))?.slug;

export function mountDashboardVideos(app: Express, router: Router, resolveSlug: SlugResolver = defaultResolver): void {
  /** 契約に TikTok があり、動画を公開できる設定の時だけ、顧客と公開URLの基点を返す。 */
  const contextOf = async (req: Request): Promise<{ slug: string; base: string } | undefined> => {
    const base = videoBaseUrl();
    const slug = await resolveSlug((req as AuthedRequest).dashboardUser.customerId);
    if (!base || !slug) return undefined;
    const allowed = (await router.getCatalogFor(slug)).some((entry) => entry.definition.name === "tiktok.post.create");
    return allowed ? { slug, base } : undefined;
  };
  const route =
    (handler: (ctx: { slug: string; base: string }, req: Request, res: Response) => Promise<void>) =>
    async (req: Request, res: Response): Promise<void> => {
      try {
        const ctx = await contextOf(req);
        if (ctx) await handler(ctx, req, res);
        else res.status(403).json({ error: "NOT_ALLOWED" });
      } catch (err) {
        await sendError(err, res);
      }
    };

  app.get("/dashboard-api/videos/options", requireAuth, async (req, res) => {
    try {
      res.json({ enabled: (await contextOf(req)) !== undefined, maxBytes: VIDEO_MAX_BYTES });
    } catch (err) {
      await sendError(err, res);
    }
  });

  app.post(
    "/dashboard-api/videos",
    requireAuth,
    route(async ({ slug }, req, res) => {
      const parsed = CreateBody.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: "INVALID_INPUT" });
        return;
      }
      res.status(201).json({ id: await createVideo({ customer: slug, ...parsed.data }) });
    }),
  );

  app.put(
    "/dashboard-api/videos/:id",
    requireAuth,
    express.raw({ type: "application/octet-stream", limit: "8mb" }),
    route(async ({ slug, base }, req, res) => {
      const offset = Offset.safeParse(req.query.offset);
      const bytes: unknown = req.body;
      if (!offset.success || !Buffer.isBuffer(bytes) || bytes.byteLength === 0) {
        res.status(400).json({ error: "INVALID_INPUT" });
        return;
      }
      const meta = await appendVideo(req.params.id, slug, offset.data, bytes);
      const url = `${base}/media/video/${req.params.id}/${encodeURIComponent(meta.name)}`;
      res.json({ received: meta.received, ...(meta.received === meta.size ? { url } : {}) });
    }),
  );
  // express.raw の上限超過はハンドラーに入る前に起きるので、ここで変換する。
  app.use("/dashboard-api/videos", (err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if ((err as { type?: string }).type !== "entity.too.large") return next(err);
    res.status(413).json({ error: "VIDEO_TOO_LARGE" });
  });
}

async function sendError(err: unknown, res: Response): Promise<void> {
  if (err instanceof VideoError) {
    res.status(ERROR_STATUS[err.code]).json({ error: err.code });
    return;
  }
  await log({
    trace_id: generateTraceId(),
    phase: "dashboard_video_failed",
    error_code: "UNKNOWN",
    message: `${err instanceof Error ? err.message : String(err)} / hint: ディスクの空きと VAIXIO_MEDIA_DIR の書き込み権限を確認してください`,
  });
  res.status(500).json({ error: "UNKNOWN_ERROR" });
}
