import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { eq } from "drizzle-orm";
import express from "express";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { closeDb, getDb } from "../../core/db/client.js";
import { type CustomerRecord, upsertCustomer } from "../../core/db/repositories/customers.js";
import { reservations } from "../../core/db/schema.js";
import { DEFAULT_RESERVATION_OPTIONS } from "../../core/domain/reservation.js";

const SLUG = `test-notion-${Date.now()}`;
const RESERVE = ["google_calendar.freebusy.query", "google_calendar.event.create", "google_calendar.event.delete", "line.message.send", "line.message.reply"];
const NOTION = ["notion.source.list", "notion.source.get", "notion.row.query", "notion.row.save"];
const state = vi.hoisted(() => ({ tools: [] as string[], customerId: "" }));
vi.mock("../../core/registry/customer-config.js", () => ({
  loadCustomerConfig: async (customer: string) => ({ customer, allowed_tools: state.tools, confirm_policy: { destructive: "dry_run_first" }, audit: false }),
}));
vi.mock("../../core/auth-vault/token-store.js", () => ({
  getOAuthToken: async (_c: string, platform: string) => (platform === "notion" ? { accessToken: "a", accountId: "w" } : undefined),
  saveOAuthToken: async () => undefined,
}));
vi.mock("./session.js", () => ({
  requireAuth: (req: { dashboardUser?: unknown }, _res: unknown, next: () => void) => {
    req.dashboardUser = { customerId: state.customerId };
    next();
  },
}));
const { loadConnectors } = await import("../../core/registry/index.js");
const { Router } = await import("../../core/router/index.js");
const { mountDashboardReservation } = await import("./reservation-routes.js");
const { runReservationNotion } = await import("../scheduler/reservation-notion-job.js");

const realFetch = globalThis.fetch;
const RECORD = "11111111-1111-1111-1111-111111111111";
const MENUS = "22222222-2222-2222-2222-222222222222";
const title = (text: string) => [{ plain_text: text }];
const column = (id: string, type: string, extra = {}) => ({ id, type, [type]: extra });
const TABLES: Record<string, unknown> = {
  [RECORD]: {
    id: RECORD,
    title: title("予約表"),
    properties: { お名前: column("title", "title"), 日時: column("d", "date"), 予約番号: column("n", "rich_text"), 状態: column("s", "status", { options: [{ name: "来店予定" }, { name: "中止" }] }) },
  },
  [MENUS]: { id: MENUS, title: title("メニュー表"), properties: { 名前: column("title", "title"), 分: column("m", "number"), 料金: column("p", "number"), 受付中: column("a", "checkbox") } },
};
const menuRow = (id: string, name: string, minutes: number | null, price: number | null, active = true) => ({
  id,
  properties: { 名前: { type: "title", title: title(name) }, 分: { type: "number", number: minutes }, 料金: { type: "number", number: price }, 受付中: { type: "checkbox", checkbox: active } },
});
type Written = { 状態: { status: { name: string } }; 予約番号: { rich_text: Array<{ text: { content: string } }> }; 日時: unknown; お名前: unknown };
const recordConfig = (patch = {}) => ({ sourceId: RECORD, columns: { name: "title", date: "d", number: "n", menu: null, status: "s" }, statusNames: { booked: "来店予定", cancelled: "中止" }, ...patch });
const menuConfig = { sourceId: MENUS, columns: { name: "title", minutes: "m", price: "p", active: "a" } };

const runIfDb = process.env.DATABASE_URL ? describe : describe.skip;

/** 画面のAPI・定期処理・DB・Router・Notionコネクタを通し、Notionだけを模擬にする。 */
runIfDb("LINE予約のNotion連携", () => {
  let customer: CustomerRecord;
  let server: Server;
  let router: InstanceType<typeof Router>;
  let menuRows: unknown[];
  let down: boolean;
  const pages = new Map<string, Written>();

  beforeAll(async () => {
    customer = await upsertCustomer(SLUG);
    state.customerId = customer.id;
    router = new Router(await loadConnectors());
    const app = express().use(express.json());
    mountDashboardReservation(app, router);
    server = app.listen(0);
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      const path = url.replace("https://api.notion.com/v1", "").split("?")[0];
      const body = init?.body ? JSON.parse(init.body as string) : undefined;
      if (down) return Response.json({}, { status: 503 });
      if (path === "/search") return Response.json({ results: Object.values(TABLES), next_cursor: null });
      if (path === `/data_sources/${MENUS}/query`) return Response.json({ results: menuRows, has_more: false });
      if (path === `/data_sources/${RECORD}/query`) {
        const hit = [...pages].find(([, p]) => p.予約番号.rich_text[0].text.content === body.filter.rich_text.equals);
        return Response.json({ results: hit ? [{ id: hit[0] }] : [] });
      }
      if (path.startsWith("/data_sources/")) return Response.json(TABLES[path.split("/")[2]] ?? {}, { status: TABLES[path.split("/")[2]] ? 200 : 404 });
      const id = init?.method === "PATCH" ? path.split("/")[2] : `33333333-3333-3333-3333-${String(pages.size).padStart(12, "0")}`;
      pages.set(id, { ...pages.get(id), ...body.properties });
      return Response.json({ id });
    });
  });
  beforeEach(() => {
    state.tools = [...RESERVE, ...NOTION];
    down = false;
  });
  afterAll(async () => {
    server.close();
    vi.unstubAllGlobals();
    await closeDb();
  });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const api = async (method: string, path: string, body?: unknown): Promise<{ status: number; body: any }> => {
    const res = await realFetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/dashboard-api/reservation${path}`, {
      method,
      headers: { "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, body: await res.json() };
  };
  const addBooking = async (createdAt = new Date()) => {
    const startsAt = new Date("2027-03-10T04:30:00Z");
    const [row] = await getDb()
      .insert(reservations)
      .values({ customerId: customer.id, userId: "U1", guestName: "田中", menuName: "カット", startsAt, endsAt: new Date(startsAt.getTime() + 3600_000), status: "booked", createdAt })
      .returning();
    return row.id;
  };
  const setStatus = (id: string, status: string) => getDb().update(reservations).set({ status }).where(eq(reservations.id, id));

  it("契約に無いお店には出さず、使えない列や選択肢は保存しない", async () => {
    state.tools = RESERVE;
    expect((await api("GET", "")).body.notion).toBeNull();
    expect((await api("GET", "/notion/sources")).status).toBe(403);
    state.tools = [...RESERVE, ...NOTION];
    expect((await api("GET", "/notion/sources")).body.sources).toHaveLength(2);
    const wrong = [
      recordConfig({ columns: { ...recordConfig().columns, date: "n" } }),
      recordConfig({ columns: { ...recordConfig().columns, menu: "n" } }),
      recordConfig({ statusNames: { booked: "予約", cancelled: "中止" } }),
      recordConfig({ sourceId: "99999999-9999-9999-9999-999999999999" }),
    ];
    for (const config of wrong) expect((await api("PUT", "/notion/record", { config })).body).toMatchObject({ error: "RESERVATION_NOTION", message: expect.any(String) });
    expect((await api("GET", "")).body.notion).toMatchObject({ connected: true, record: null, menus: null });
  });

  it("設定した後の予約だけを1回ずつ書き、取り消しは同じ行を書き換える", async () => {
    await addBooking(new Date(Date.now() - 60_000));
    expect((await api("PUT", "/notion/record", { config: recordConfig() })).body.notion.record.sourceName).toBe("予約表");
    const id = await addBooking();
    await runReservationNotion(router, false);
    await runReservationNotion(router, false);
    expect(pages.size).toBe(1);
    const [page] = pages.values();
    expect(page).toMatchObject({ お名前: { title: [{ text: { content: "田中" } }] }, 日時: { date: { start: "2027-03-10T13:30:00+09:00", end: "2027-03-10T14:30:00+09:00" } }, 状態: { status: { name: "来店予定" } } });
    await setStatus(id, "cancelled");
    await runReservationNotion(router, false);
    expect([...pages.values()].map((p) => p.状態.status.name)).toEqual(["中止"]);
  });

  it("Notionが止まっていれば間隔を空けてやり直し、続けば画面に出す", async () => {
    await addBooking();
    down = true;
    let now = Date.now();
    for (let i = 0; i < 3; i++) await runReservationNotion(router, false, new Date((now += 10 * 60_000)));
    expect((await api("GET", "")).body.notion.recordFailures).toBe(1);
    down = false;
    await runReservationNotion(router, false, new Date(now + 1000));
    expect(pages.size).toBe(1);
    await runReservationNotion(router, false, new Date(now + 60 * 60_000));
    expect(pages.size).toBe(2);
    expect((await api("GET", "")).body.notion.recordFailures).toBe(0);
  });

  it("メニューを読み込み、読めない行は知らせ、止まっている間は前のメニューを使う", async () => {
    menuRows = [menuRow("a", "カット", 60, 4000), menuRow("b", "カラー", null, null), menuRow("c", "休止", 30, null, false), menuRow("d", "", null, null)];
    const saved = (await api("PUT", "/notion/menus", { config: menuConfig })).body;
    expect(saved.options.menus).toMatchObject([{ name: "カット", minutes: 60, price: 4000, active: true }]);
    expect(saved.notion.menusError).toContain("カラー");

    down = true;
    const failed = (await api("POST", "/notion/menus/sync")).body;
    expect(failed.options.menus).toHaveLength(1);
    expect(failed.notion.menusError).toContain("読み込めませんでした");

    // 開いたままの画面から古いメニューで保存しても、Notionの内容が残る
    down = false;
    menuRows = [menuRow("a", "カットA", 45, null)];
    await runReservationNotion(router, true);
    const kept = (await api("PUT", "", { enabled: false, options: { ...DEFAULT_RESERVATION_OPTIONS, capacity: 2, menus: [] } })).body;
    expect(kept.options).toMatchObject({ capacity: 2, menus: [{ id: saved.options.menus[0].id, name: "カットA", minutes: 45 }] });
    expect(kept.notion.menusError).toBeNull();

    // 全部を休止にしたら、前のメニューで受け付け続けない
    menuRows = [menuRow("a", "カットA", 45, null, false)];
    expect((await api("POST", "/notion/menus/sync")).body.options.menus).toEqual([]);
    await api("PUT", "/notion/menus", { config: null });
    expect((await api("PUT", "", { enabled: false, options: DEFAULT_RESERVATION_OPTIONS })).body.notion.menus).toBeNull();
  });
});
