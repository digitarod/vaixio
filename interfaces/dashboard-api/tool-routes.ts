import type { Express } from "express";
import { findCustomerById } from "../../core/db/repositories/customers.js";
import type { ErrorCode } from "../../core/domain/schemas.js";
import type { Router } from "../../core/router/index.js";
import { generateTraceId } from "../../core/telemetry/trace.js";
import { type AuthedRequest, requireAuth } from "./session.js";

/**
 * ダッシュボード（人間の担当者）から呼べるツール。診断系(vaixio.replay等)は画面から呼ばせない。
 * 実行は必ず Router を通すので、allowed_tools・dry_run必須・入力検証・監査ログはMCP/RESTと同じ。
 * 仕様: specs/dashboard-post.md
 */
export const DASHBOARD_TOOLS: readonly string[] = [
  "tiktok.creator.info",
  "tiktok.post.create",
  "tiktok.post.status",
  "instagram.post.create",
  "vaixio.post.schedule",
  "vaixio.post.schedule.list",
  "vaixio.post.schedule.cancel",
];

const ERROR_STATUS: Record<ErrorCode, number> = {
  AUTH_EXPIRED: 401,
  RATE_LIMITED: 429,
  INVALID_INPUT: 400,
  UPSTREAM_DOWN: 503,
  NOT_ALLOWED: 403,
  UNKNOWN: 500,
};

type CustomerSlugResolver = (customerId: string) => Promise<string | undefined>;

const defaultResolver: CustomerSlugResolver = async (customerId) => (await findCustomerById(customerId))?.slug;

export function mountDashboardTools(app: Express, router: Router, resolveSlug: CustomerSlugResolver = defaultResolver): void {
  app.get("/dashboard-api/tools", requireAuth, async (req, res) => {
    const slug = await resolveSlug((req as AuthedRequest).dashboardUser.customerId);
    const catalog = slug ? await router.getCatalogFor(slug) : [];
    const allowed = new Set(catalog.map((entry) => entry.definition.name));
    res.json({ tools: DASHBOARD_TOOLS.filter((name) => allowed.has(name)) });
  });

  app.post("/dashboard-api/tools/:toolName", requireAuth, async (req, res) => {
    const { toolName } = req.params;
    if (!DASHBOARD_TOOLS.includes(toolName)) {
      res.status(404).json({ error: "TOOL_NOT_AVAILABLE" });
      return;
    }
    const slug = await resolveSlug((req as AuthedRequest).dashboardUser.customerId);
    if (!slug) {
      res.status(403).json({ error: "NOT_ALLOWED", message: "顧客情報が見つかりません", hint: "担当者に連絡してください" });
      return;
    }

    const traceId = generateTraceId();
    const result = await router.handleToolCall({ toolName, args: req.body ?? {}, customer: slug, traceId });
    res.setHeader("X-Trace-Id", traceId);
    if (result.ok) {
      res.json({ ok: true, data: result.data, trace_id: traceId });
      return;
    }
    res.status(ERROR_STATUS[result.error.code]).json({
      error: result.error.code,
      message: result.error.message,
      hint: result.error.hint,
      trace_id: traceId,
    });
  });
}
