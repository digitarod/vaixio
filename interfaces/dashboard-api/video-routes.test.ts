import express from "express";
import { mkdtemp, rm } from "node:fs/promises";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Router } from "../../core/router/index.js";

vi.mock("./auth-service.js", () => ({
  resolveSession: vi.fn(async (id: string) => (id === "acme" || id === "other" ? { id: "u1", customerId: id } : undefined)),
}));

const { mountDashboardVideos } = await import("./video-routes.js");
const { mountMedia } = await import("../media/mount.js");
const { purgeVideos, VIDEO_ID_IN_URL, VIDEO_MAX_BYTES } = await import("../media/video-store.js");

const getCatalogFor = vi.fn();
const DAY = 24 * 60 * 60 * 1000;
const video = (brand = "isom", length = 100) => Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from(`ftyp${brand}`), Buffer.alloc(length - 12, 7)]);

describe("dashboard video routes", () => {
  let server: Server;
  let origin: string;
  let dir: string;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "vaixio-video-"));
    const app = express();
    app.use(express.json());
    mountDashboardVideos(app, { getCatalogFor } as unknown as Router, async (id) => id);
    mountMedia(app);
    await new Promise<void>((resolve) => {
      server = app.listen(0, () => resolve());
    });
    const address = server.address();
    if (address && typeof address === "object") origin = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
    vi.unstubAllEnvs();
    await rm(dir, { recursive: true, force: true });
  });

  beforeEach(() => {
    vi.stubEnv("VAIXIO_MEDIA_DIR", dir);
    vi.stubEnv("VAIXIO_VIDEO_BASE_URL", "https://v.example.com/");
    vi.stubEnv("TIKTOK_MEDIA_URL_PREFIXES", "https://example.com/, https://v.example.com/");
    getCatalogFor.mockReset().mockResolvedValue([{ definition: { name: "tiktok.post.create" } }]);
  });

  const headers = (session: string, type: string) => ({ Cookie: `dashboard_session=${session}`, "Content-Type": type });
  const options = async (session = "acme") => fetch(`${origin}/dashboard-api/videos/options`, { headers: headers(session, "application/json") });
  const create = (size: number, name = "春 の新作.mp4", session = "acme") =>
    fetch(`${origin}/dashboard-api/videos`, { method: "POST", headers: headers(session, "application/json"), body: JSON.stringify({ name, size }) });
  const createId = async (size: number, name?: string) => ((await (await create(size, name)).json()) as { id: string }).id;
  const put = (id: string, offset: number, bytes: Buffer, session = "acme") =>
    fetch(`${origin}/dashboard-api/videos/${id}?offset=${offset}`, { method: "PUT", headers: headers(session, "application/octet-stream"), body: new Uint8Array(bytes) });

  it("requires a session, the TikTok contract and a verified base URL", async () => {
    expect((await options("bad")).status).toBe(401);
    expect(await (await options()).json()).toEqual({ enabled: true, maxBytes: VIDEO_MAX_BYTES });
    vi.stubEnv("TIKTOK_MEDIA_URL_PREFIXES", "https://example.com/");
    expect(await (await options()).json()).toMatchObject({ enabled: false });
    vi.stubEnv("TIKTOK_MEDIA_URL_PREFIXES", "https://v.example.com/");
    getCatalogFor.mockResolvedValue([{ definition: { name: "instagram.post.create" } }]);
    expect(await (await options()).json()).toMatchObject({ enabled: false });
    expect((await create(100)).status).toBe(403);
  });

  it("assembles chunks, tolerates a repeated chunk and serves only the finished file", async () => {
    const bytes = video("isom", 100);
    const id = await createId(100);
    expect(await (await put(id, 0, bytes.subarray(0, 60))).json()).toEqual({ received: 60 });
    expect(await (await put(id, 0, bytes.subarray(0, 60))).json()).toEqual({ received: 60 });
    expect((await put(id, 70, bytes.subarray(70))).status).toBe(409);
    expect((await fetch(`${origin}/media/video/${id}`)).status).toBe(404);

    const { url } = (await (await put(id, 60, bytes.subarray(60))).json()) as { url: string };
    expect(url).toBe(`https://v.example.com/media/video/${id}/${encodeURIComponent("春 の新作.mp4")}`);
    expect(VIDEO_ID_IN_URL.exec(url)?.[1]).toBe(id);
    const path = new URL(url).pathname;
    const res = await fetch(origin + path);
    expect(res.headers.get("content-type")).toBe("video/mp4");
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(Buffer.from(await res.arrayBuffer())).toEqual(bytes);
    const part = await fetch(origin + path, { headers: { Range: "bytes=10-19" } });
    expect(part.status).toBe(206);
    expect(Buffer.from(await part.arrayBuffer())).toEqual(bytes.subarray(10, 20));
  });

  it("recognises MOV and refuses other files", async () => {
    const mov = await createId(100, "a.mov");
    expect((await put(mov, 0, video("qt  "))).status).toBe(200);
    expect((await fetch(`${origin}/media/video/${mov}`)).headers.get("content-type")).toBe("video/quicktime");
    for (const bytes of [Buffer.alloc(100, 1), video("heic"), video("M4A ")]) {
      const res = await put(await createId(100), 0, bytes);
      expect([res.status, await res.json()]).toEqual([400, { error: "VIDEO_UNSUPPORTED" }]);
    }
  });

  it("hides other shops' videos and limits sizes", async () => {
    const id = await createId(100);
    expect((await put(id, 0, video(), "other")).status).toBe(404);
    expect((await put("../../x", 0, video())).status).toBe(404);
    expect((await put(id, 0, video("isom", 101))).status).toBe(413);
    expect((await put(id, 0, Buffer.alloc(8 * 1024 * 1024 + 1))).status).toBe(413);
    expect((await create(VIDEO_MAX_BYTES + 1)).status).toBe(413);
    expect((await create(0)).status).toBe(400);
    const statuses: number[] = [];
    for (let i = 0; i < 16; i += 1) statuses.push((await create(VIDEO_MAX_BYTES, "big.mp4", "other")).status);
    expect(statuses).toEqual([...Array(15).fill(201), 409]);
  });

  it("deletes videos after a day unless a scheduled post still uses them", async () => {
    await purgeVideos(new Set(), new Date(Date.now() + 2 * DAY));
    const [kept, dropped] = [await createId(100), await createId(100)];
    for (const id of [kept, dropped]) await put(id, 0, video());
    const status = async (id: string) => (await fetch(`${origin}/media/video/${id}`)).status;
    expect(await purgeVideos(new Set(), new Date(Date.now() + DAY / 2))).toBe(0);
    expect(await purgeVideos(new Set([kept]), new Date(Date.now() + 5 * DAY))).toBe(1);
    expect([await status(kept), await status(dropped)]).toEqual([200, 404]);
    expect(await purgeVideos(new Set(), new Date(Date.now() + 5.5 * DAY))).toBe(0);
    expect(await purgeVideos(new Set(), new Date(Date.now() + 6 * DAY + 60_000))).toBe(1);
  });
});
