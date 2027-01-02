import { z } from "zod";
import type { ToolInvocationResult } from "../../core/domain/schemas.js";
import type { Connector, ConnectorContext, HealthStatus } from "../../core/ports/connector.js";
import { connectedToken } from "./token.js";

/**
 * Googleカレンダー（specs/line-reservation.md §6）。予定の中身は読まず、空いていない時間だけを調べる。
 * 書き込むのは、連携した時に作った「VAIXIO予約」カレンダー（トークンの accountId）だけ。
 */
const apiBase = (): string => process.env.GOOGLE_CALENDAR_API_BASE_URL || "https://www.googleapis.com/calendar/v3";

const FreeBusyArgs = z.object({ calendar_ids: z.array(z.string()).min(1), time_min: z.string(), time_max: z.string() });
const EventId = z.string().regex(/^[0-9a-v]{5,64}$/);
const CreateArgs = z.object({ event_id: EventId, summary: z.string(), description: z.string().optional(), start: z.string(), end: z.string() });
const DeleteArgs = z.object({ event_id: EventId });

const FreeBusyResponse = z.object({
  calendars: z.record(
    z.string(),
    z.object({
      busy: z.array(z.object({ start: z.string(), end: z.string() })).default([]),
      errors: z.array(z.object({ reason: z.string() })).default([]),
    }),
  ),
});

const adapter: Connector = {
  async invoke(toolName: string, args: unknown, ctx: ConnectorContext): Promise<ToolInvocationResult> {
    switch (toolName) {
      case "google_calendar.freebusy.query":
        return freeBusy(FreeBusyArgs.parse(args), ctx);
      case "google_calendar.event.create":
        return createEvent(CreateArgs.parse(args), ctx);
      case "google_calendar.event.delete":
        return deleteEvent(DeleteArgs.parse(args), ctx);
      default:
        return {
          ok: false,
          error: { code: "NOT_ALLOWED", message: `unknown tool: ${toolName}`, retriable: false, hint: "manifest.json の tools 一覧を確認してください" },
        };
    }
  },

  async healthCheck(): Promise<HealthStatus> {
    // トークンはお店ごとのため、アダプタを読み込めていることだけを示す
    return { platform: "google_calendar", healthy: true };
  },
};

async function freeBusy(args: z.infer<typeof FreeBusyArgs>, ctx: ConnectorContext): Promise<ToolInvocationResult> {
  const token = await connectedToken(ctx.customer);
  const res = await call(token.accessToken, "POST", "/freeBusy", {
    timeMin: args.time_min,
    timeMax: args.time_max,
    items: args.calendar_ids.map((id) => ({ id })),
  });
  if (!res.ok) throw await apiError(res);
  const { calendars } = FreeBusyResponse.parse(await res.json());
  const results = Object.values(calendars);
  // 1つでも確かめられないカレンダーがあれば、空きとして扱わない
  const reasons = results.flatMap((c) => c.errors.map((e) => e.reason));
  if (reasons.length > 0 || results.length < new Set(args.calendar_ids).size) {
    return {
      ok: false,
      error: {
        code: reasons.includes("notFound") ? "INVALID_INPUT" : "UPSTREAM_DOWN",
        message: `calendar not readable: ${reasons.join(", ") || "missing"}`,
        retriable: !reasons.includes("notFound"),
        hint: "「空きを調べるカレンダー」のIDと、連携したGoogleアカウントに共有されているかを確認してください",
      },
    };
  }
  return { ok: true, data: { busy: results.flatMap((c) => c.busy) } };
}

async function createEvent(args: z.infer<typeof CreateArgs>, ctx: ConnectorContext): Promise<ToolInvocationResult> {
  if (ctx.dryRun) return { ok: true, data: { dry_run: true, would_create: { start: args.start, end: args.end } } };
  const token = await connectedToken(ctx.customer);
  const res = await call(token.accessToken, "POST", eventsPath(token.accountId), {
    id: args.event_id,
    summary: args.summary,
    description: args.description,
    start: { dateTime: args.start, timeZone: "Asia/Tokyo" },
    end: { dateTime: args.end, timeZone: "Asia/Tokyo" },
  });
  // 409 は、同じIDで登録済み（応答だけ届かなかった場合のやり直し）
  if (!res.ok && res.status !== 409) throw await apiError(res);
  return { ok: true, data: { created: true } };
}

async function deleteEvent(args: z.infer<typeof DeleteArgs>, ctx: ConnectorContext): Promise<ToolInvocationResult> {
  if (ctx.dryRun) return { ok: true, data: { dry_run: true, would_delete: args.event_id } };
  const token = await connectedToken(ctx.customer);
  const res = await call(token.accessToken, "DELETE", `${eventsPath(token.accountId)}/${args.event_id}`);
  // お店がカレンダーで先に消していても、消えていればよい
  if (!res.ok && res.status !== 404 && res.status !== 410) throw await apiError(res);
  return { ok: true, data: { deleted: true } };
}

const eventsPath = (calendarId: string): string => `/calendars/${encodeURIComponent(calendarId)}/events`;

function call(accessToken: string, method: string, path: string, body?: unknown): Promise<Response> {
  return fetch(`${apiBase()}${path}`, {
    method,
    signal: AbortSignal.timeout(10_000),
    headers: { Authorization: `Bearer ${accessToken}`, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
}

/** Googleの理由だけを残す（お客様の名前が入りうる本文は残さない）。回数の制限は403でも届く。 */
async function apiError(res: Response): Promise<Error> {
  const body = z
    .object({ error: z.object({ errors: z.array(z.object({ reason: z.string() })).default([]) }) })
    .safeParse(await res.json().catch(() => undefined));
  const reason = body.success ? body.data.error.errors[0]?.reason : undefined;
  const limited = res.status === 403 && /limitexceeded/i.test(reason ?? "");
  return Object.assign(new Error(`google calendar api error (${res.status}): ${reason ?? "unknown"}`), { status: limited ? 429 : res.status });
}

export default adapter;
