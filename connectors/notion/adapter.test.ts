import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const store = vi.hoisted(() => ({ token: undefined as Record<string, unknown> | undefined }));
vi.mock("../../core/auth-vault/token-store.js", () => ({
  getOAuthToken: async () => store.token,
  saveOAuthToken: async (t: Record<string, unknown>) => void (store.token = t),
}));
const { default: adapter } = await import("./adapter.js");

const ctx = { traceId: "t", customer: "shop", dryRun: false };
const SOURCE = "11111111-1111-1111-1111-111111111111";
const ROW = "22222222-2222-2222-2222-222222222222";
const title = (text: string) => [{ plain_text: text }];
const json = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status });
const SOURCE_BODY = {
  id: SOURCE,
  title: title("予約"),
  properties: {
    お名前: { id: "title", type: "title", title: {} },
    日時: { id: "d1", type: "date", date: {} },
    番号: { id: "n%3A", type: "rich_text", rich_text: {} },
    状態: { id: "s1", type: "status", status: { options: [{ id: "x", name: "予約" }] } },
    分: { id: "m1", type: "number", number: {} },
  },
};
const SAVE = {
  source_id: SOURCE,
  key_column: "n%3A",
  values: [{ column_id: "title", text: "田中" }, { column_id: "d1", start: "2027-01-10T13:30:00+09:00", end: "2027-01-10T14:30:00+09:00" }, { column_id: "n%3A", text: "R-1" }, { column_id: "s1", text: "予約" }],
};
let calls: Array<{ method: string; path: string; body: Record<string, unknown> | undefined; auth: string }>;
let routes: Record<string, () => Response>;

describe("notion adapter (fixture)", () => {
  beforeEach(() => {
    vi.stubEnv("NOTION_CLIENT_ID", "id");
    vi.stubEnv("NOTION_CLIENT_SECRET", "secret");
    store.token = { accessToken: "a", refreshToken: "r", accountId: "w" };
    calls = [];
    routes = { [`GET /data_sources/${SOURCE}`]: () => json(200, SOURCE_BODY) };
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      const path = url.replace("https://api.notion.com/v1", "");
      calls.push({ method: init.method!, path, body: init.body ? JSON.parse(init.body as string) : undefined, auth: (init.headers as Record<string, string>).Authorization });
      return (routes[`${init.method} ${path.split("?")[0]}`] ?? (() => json(500)))();
    });
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });
  const invoke = (tool: string, args: unknown, dryRun = false) => adapter.invoke(tool, args, { ...ctx, dryRun });

  it("表の一覧は続きも読み、ゴミ箱の表は出さない", async () => {
    let page = 0;
    routes["POST /search"] = () =>
      ++page === 1
        ? json(200, { results: [{ id: "a", title: title("予約") }, { id: "b", title: title("古い"), in_trash: true }], next_cursor: "c" })
        : json(200, { results: [{ id: "c", title: [] }], next_cursor: null });
    expect(await invoke("notion.source.list", {})).toEqual({ ok: true, data: { sources: [{ id: "a", name: "予約" }, { id: "c", name: "（名前のない表）" }] } });
    expect(calls[1].body).toMatchObject({ start_cursor: "c", filter: { property: "object", value: "data_source" } });
  });

  it("列の種類と選択肢を返す", async () => {
    const result = await invoke("notion.source.get", { source_id: SOURCE });
    expect(result).toMatchObject({ ok: true, data: { name: "予約", columns: expect.arrayContaining([{ id: "s1", name: "状態", type: "status", options: ["予約"] }]) } });
  });

  it("行は指定した列だけを、今の列の名前で読む", async () => {
    routes[`POST /data_sources/${SOURCE}/query`] = () =>
      json(200, { results: [{ id: ROW, properties: { お名前: { type: "title", title: title("カット") }, 分: { type: "number", number: 60 } } }], has_more: false });
    expect(await invoke("notion.row.query", { source_id: SOURCE, column_ids: ["title", "m1"] })).toEqual({
      ok: true,
      data: { rows: [{ id: ROW, values: { title: "カット", m1: 60 } }], has_more: false },
    });
    expect(new URLSearchParams(calls[1].path.split("?")[1]).getAll("filter_properties")).toEqual(["お名前", "分"]);
  });

  it("新しい行を作り、同じ予約番号の行があれば書き換える", async () => {
    let found: unknown[] = [];
    routes[`POST /data_sources/${SOURCE}/query`] = () => json(200, { results: found });
    routes["POST /pages"] = () => json(200, { id: ROW });
    routes[`PATCH /pages/${ROW}`] = () => json(200, { id: ROW });
    expect(await invoke("notion.row.save", SAVE)).toEqual({ ok: true, data: { row_id: ROW } });
    expect(calls[1].body?.filter).toEqual({ property: "番号", rich_text: { equals: "R-1" } });
    expect(calls[2].body).toEqual({
      parent: { type: "data_source_id", data_source_id: SOURCE },
      properties: {
        お名前: { title: [{ type: "text", text: { content: "田中" } }] },
        日時: { date: { start: "2027-01-10T13:30:00+09:00", end: "2027-01-10T14:30:00+09:00" } },
        番号: { rich_text: [{ type: "text", text: { content: "R-1" } }] },
        状態: { status: { name: "予約" } },
      },
    });
    found = [{ id: ROW }];
    await invoke("notion.row.save", SAVE);
    expect(calls.at(-1)).toMatchObject({ method: "PATCH", path: `/pages/${ROW}` });
  });

  it("お店が消した行は作り直さず、ほかの失敗はエラーにする", async () => {
    routes[`PATCH /pages/${ROW}`] = () => json(400, { code: "validation_error", message: "田中" });
    routes[`GET /pages/${ROW}`] = () => json(200, { in_trash: true });
    expect(await invoke("notion.row.save", { ...SAVE, row_id: ROW })).toEqual({ ok: true, data: { row_id: ROW, removed: true } });
    routes[`GET /pages/${ROW}`] = () => json(200, { in_trash: false });
    await expect(invoke("notion.row.save", { ...SAVE, row_id: ROW })).rejects.toMatchObject({ status: 400, message: expect.not.stringContaining("田中") });
    expect(calls.some((c) => c.method === "POST")).toBe(false);
  });

  it("dry_run では呼び出さず、消えた列・見えない表は選び直しを案内する", async () => {
    await invoke("notion.row.save", SAVE, true);
    expect(calls).toEqual([]);
    await expect(invoke("notion.row.query", { source_id: SOURCE, column_ids: ["gone"] })).rejects.toMatchObject({ code: "INVALID_INPUT" });
    routes[`GET /data_sources/${SOURCE}`] = () => json(404, { code: "object_not_found" });
    await expect(invoke("notion.source.get", { source_id: SOURCE })).rejects.toMatchObject({ code: "INVALID_INPUT", hint: expect.stringContaining("許可画面") });
  });

  it("401なら同時に来ても1回だけ更新し、更新できなければ再連携、障害は障害として扱う", async () => {
    let refreshed = 0;
    routes[`GET /data_sources/${SOURCE}`] = () => (calls.at(-1)!.auth === "Bearer new" ? json(200, SOURCE_BODY) : json(401));
    routes["POST /oauth/token"] = () => (refreshed++, json(200, { access_token: "new", refresh_token: "r2" }));
    await Promise.all([invoke("notion.source.get", { source_id: SOURCE }), invoke("notion.source.get", { source_id: SOURCE })]);
    expect(refreshed).toBe(1);
    expect(store.token).toMatchObject({ accessToken: "new", refreshToken: "r2" });
    store.token = { ...store.token, accessToken: "old" };
    routes["POST /oauth/token"] = () => json(503);
    await expect(invoke("notion.source.get", { source_id: SOURCE })).rejects.toMatchObject({ status: 503 });
    routes["POST /oauth/token"] = () => json(400, { code: "invalid_grant" });
    await expect(invoke("notion.source.get", { source_id: SOURCE })).rejects.toMatchObject({ code: "AUTH_EXPIRED" });
    store.token = undefined;
    await expect(invoke("notion.source.get", { source_id: SOURCE })).rejects.toMatchObject({ code: "AUTH_EXPIRED" });
  });

  it("知らないツールは NOT_ALLOWED", async () => {
    expect(await invoke("notion.unknown", {})).toMatchObject({ ok: false, error: { code: "NOT_ALLOWED" } });
  });
});
