import { afterAll, describe, expect, it, vi } from "vitest";
import { closeDb } from "../../core/db/client.js";
import { upsertCustomer } from "../../core/db/repositories/customers.js";
import { saveReservationSettings } from "../../core/db/repositories/reservations.js";
import { DEFAULT_RESERVATION_OPTIONS } from "../../core/domain/reservation.js";

const SLUG = `test-reserve-router-${Date.now()}`;
const TOOLS = ["google_calendar.freebusy.query", "google_calendar.event.create", "google_calendar.event.delete", "line.message.send", "line.message.reply"];
vi.mock("../../core/registry/customer-config.js", () => ({
  loadCustomerConfig: async (customer: string) => ({ customer, allowed_tools: TOOLS, confirm_policy: { destructive: "dry_run_first" }, audit: false }),
}));
vi.mock("../../core/registry/line-connection.js", () => ({ resolveLineAccessToken: async () => "line-token" }));
vi.mock("../../core/auth-vault/token-store.js", () => ({
  getOAuthToken: async () => ({ accessToken: "a", refreshToken: "r", accountId: "cal", expiresAt: new Date(Date.now() + 3600_000).toISOString() }),
  saveOAuthToken: async () => undefined,
}));
const { loadConnectors } = await import("../../core/registry/index.js");
const { Router } = await import("../../core/router/index.js");
const { flightRecorder } = await import("../../core/telemetry/flight-recorder.js");
const { handleReservationEvent } = await import("./reservation-flow.js");

const runIfDb = process.env.DATABASE_URL ? describe : describe.skip;

/** 実際のRouter・スキーマ・コネクタを通し、LINEとGoogleへ送る形まで確かめる。 */
runIfDb("LINE予約を本物のRouterで通す", () => {
  afterAll(async () => {
    vi.unstubAllGlobals();
    await closeDb();
  });

  it("メニューの選択からカレンダーへの登録まで通り、お名前を記録に残さない", async () => {
    const customer = await upsertCustomer(SLUG);
    const name = "とても長いメニューの名前でもボタンに収まることを確かめるための名前です";
    await saveReservationSettings(customer.id, true, { ...DEFAULT_RESERVATION_OPTIONS, slotMinutes: 15, menus: [{ id: "a1", name, minutes: 60, price: null, active: true }] });
    const line: Array<{ messages: Array<{ text?: string; quickReply?: { items: Array<{ action: { label: string; data?: string } }> }; template?: { actions: Array<{ label: string; data: string }> } }> }> = [];
    const events: unknown[] = [];
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      const body = init?.body ? JSON.parse(init.body as string) : undefined;
      if (url.endsWith("/freeBusy")) return Response.json({ calendars: { primary: { busy: [] } } });
      if (url.includes("/calendars/cal/events")) events.push(body);
      else line.push(body);
      return Response.json({});
    });
    const router = new Router(await loadConnectors());
    const now = new Date("2027-01-08T00:00:00Z");
    const send = (event: { kind: "text"; text: string } | { kind: "postback"; data: string }) =>
      handleReservationEvent(router, SLUG, customer.id, { userId: "U1", replyToken: "rt", ...event }, false, now);
    const first = () => {
      const { quickReply, template } = line.at(-1)!.messages.at(-1)!;
      return (quickReply?.items[0].action ?? template!.actions[0]).data!;
    };

    await send({ kind: "text", text: "予約" });
    for (let step = 0; step < 3; step++) await send({ kind: "postback", data: first() });
    expect(line.at(-1)!.messages[0].text).toContain("お名前を、このトークに送ってください");
    await send({ kind: "text", text: "秘密の田中" });
    await send({ kind: "postback", data: first() });

    expect(line.at(-1)!.messages[0].text).toContain("予約を受け付けました");
    expect(events).toMatchObject([{ summary: `${name} 秘密の田中様`, start: { timeZone: "Asia/Tokyo" } }]);
    expect((events[0] as { id: string }).id).toMatch(/^[0-9a-v]{32}$/);
    const recorded = JSON.stringify([...(flightRecorder as unknown as { byTraceId: Map<string, unknown> }).byTraceId.values()]);
    expect(recorded).toContain("お客様の情報を含むため");
    expect(recorded).not.toContain("秘密の田中");
  });
});
