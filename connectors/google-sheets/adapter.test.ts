import { afterEach, describe, expect, it, vi } from "vitest";
import { classifyError } from "../../core/resilience/error-taxonomy.js";
import adapter, { parseSheetUrl } from "./adapter.js";
import { parseCsv } from "./csv.js";

const ctx = { traceId: "tr_test", customer: "test", dryRun: false };
const ID = "1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms";
const URL_ = `https://docs.google.com/spreadsheets/d/${ID}/edit?usp=sharing#gid=12`;
const csv = (body: string, headers: Record<string, string> = {}) => new Response(body, { headers: { "content-type": "text/csv; charset=utf-8", ...headers } });
const redirect = (location: string) => new Response(null, { status: 307, headers: { location } });

function respond(...responses: Response[]) {
  const fetchMock = vi.fn(async (_url: string) => responses.shift()!);
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}
const read = (url = URL_) => adapter.invoke("google_sheets.sheet.read", { url }, ctx);
const codeOf = async (promise: Promise<unknown>) => classifyError(await promise.catch((e: unknown) => e));

describe("google_sheets adapter (fixture)", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("reads the opened sheet through the Google download host", async () => {
    const name = encodeURIComponent("よくある質問 - シート1.csv");
    const fetchMock = respond(redirect("https://doc-08.googleusercontent.com/export/x"), csv("質問,答え\r\n駐車場,2台\r\n", { "content-disposition": `attachment; filename="x.csv"; filename*=UTF-8''${name}` }));
    expect(await read()).toEqual({ ok: true, data: { name: "よくある質問 - シート1", rows: [["質問", "答え"], ["駐車場", "2台"]] } });
    expect(fetchMock.mock.calls[0][0]).toBe(`https://docs.google.com/spreadsheets/d/${ID}/export?format=csv&gid=12`);
  });

  it.each([
    "https://example.com/spreadsheets/d/" + ID,
    "https://docs.google.com.example.com/spreadsheets/d/" + ID,
    "http://docs.google.com/spreadsheets/d/" + ID,
    "https://docs.google.com/document/d/" + ID,
    "https://docs.google.com/spreadsheets/d/e/2PACX-abc/pub",
    "http://127.0.0.1/",
    "こんにちは",
  ])("does not connect anywhere for %s", async (url) => {
    const fetchMock = respond();
    expect(await read(url)).toMatchObject({ ok: false, error: { code: "INVALID_INPUT" } });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("does not follow a redirect outside of Google's file hosts, and explains sharing", async () => {
    for (const to of ["https://accounts.google.com/ServiceLogin", "http://169.254.169.254/latest", "https://googleusercontent.com.example.com/"]) {
      const fetchMock = respond(redirect(to));
      const error = await codeOf(read());
      expect(error.code).toBe("INVALID_INPUT");
      expect(error.hint).toContain("リンクを知っている全員");
      expect(fetchMock).toHaveBeenCalledTimes(1);
    }
  });

  it("rejects a login page, a large sheet, and maps outages", async () => {
    respond(new Response("<html>", { headers: { "content-type": "text/html" } }));
    expect((await codeOf(read())).code).toBe("INVALID_INPUT");
    respond(csv("あ".repeat(400_000)));
    expect((await codeOf(read())).code).toBe("INVALID_INPUT");
    respond(new Response("", { status: 503 }));
    expect((await codeOf(read())).code).toBe("UPSTREAM_DOWN");
  });

  it("finds the sheet number in each form of the link", () => {
    expect(parseSheetUrl(`https://docs.google.com/spreadsheets/d/${ID}/edit?gid=5#gid=7`)).toEqual({ id: ID, gid: "7" });
    expect(parseSheetUrl(`https://docs.google.com/spreadsheets/u/1/d/${ID}/edit?gid=5`)).toEqual({ id: ID, gid: "5" });
    expect(parseSheetUrl(`https://docs.google.com/spreadsheets/d/${ID}`)).toEqual({ id: ID, gid: "" });
  });

  it("parses quoted cells", () => {
    expect(parseCsv('\uFEFFa,"b ""c"", d"\n"1\n2",\n')).toEqual([["a", 'b "c", d'], ["1\n2", ""]]);
  });

  it("returns NOT_ALLOWED for an unknown tool", async () => {
    expect(await adapter.invoke("google_sheets.none", {}, ctx)).toMatchObject({ ok: false, error: { code: "NOT_ALLOWED" } });
  });
});
