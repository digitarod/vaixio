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
vi.mock("../../core/auth-vault/token-store.js", () => ({
  getOAuthToken: vi.fn(async (_slug: string, platform: string) => (platform === "instagram" ? { accountName: "acme_salon" } : undefined)),
}));

const { mountDashboardPhotos } = await import("./photo-routes.js");

const GOOGLE_TOOLS = ["google_business_profile.post.create", "google_business_profile.photo.add", "google_business_profile.location.list"];
const handleToolCall = vi.fn();
const getCatalogFor = vi.fn();
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x02, 0x58, 0x03, 0x20, 0x03, 0x00, 0x00, 0x00, 0x00]);

describe("dashboard photo routes", () => {
  let server: Server;
  let baseUrl: string;
  let dir: string;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "vaixio-photo-"));
    vi.stubEnv("VAIXIO_MEDIA_DIR", dir);
    vi.stubEnv("VAIXIO_PUBLIC_BASE_URL", "https://app.example.com");
    const app = express();
    app.use(express.json());
    mountDashboardPhotos(app, { handleToolCall, getCatalogFor } as unknown as Router, async (id) => id);
    await new Promise<void>((resolve) => {
      server = app.listen(0, () => resolve());
    });
    const address = server.address();
    if (address && typeof address === "object") baseUrl = `http://127.0.0.1:${address.port}/dashboard-api`;
  });

  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
    vi.unstubAllEnvs();
    await rm(dir, { recursive: true, force: true });
  });

  const allow = (names: string[]) => getCatalogFor.mockResolvedValue(names.map((name) => ({ definition: { name } })));

  beforeEach(() => {
    handleToolCall.mockReset().mockResolvedValue({ ok: true, data: { media_id: "m1" } });
    getCatalogFor.mockReset();
    allow(["instagram.post.create", ...GOOGLE_TOOLS]);
  });

  const upload = (bytes: Buffer = JPEG, session = "acme", type = "image/jpeg") =>
    fetch(`${baseUrl}/photos`, { method: "POST", headers: { "Content-Type": type, Cookie: `dashboard_session=${session}` }, body: new Uint8Array(bytes) });
  const uploadId = async (session?: string) => ((await (await upload(JPEG, session)).json()) as { id: string }).id;
  const post = (body: Record<string, unknown>) =>
    fetch(`${baseUrl}/photo-post`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: "dashboard_session=acme" },
      body: JSON.stringify({ caption: "", targets: ["instagram"], dry_run: true, ...body }),
    });

  it("requires a session", async () => {
    expect((await upload(JPEG, "bad")).status).toBe(401);
  });

  it("lists contracted targets with their connection state", async () => {
    const options = () => fetch(`${baseUrl}/photo-post/options`, { headers: { Cookie: "dashboard_session=acme" } }).then((r) => r.json());
    expect(await options()).toEqual({
      targets: [
        { target: "instagram", connected: true, accountName: "acme_salon" },
        { target: "google_business_profile", connected: false, accountName: null },
      ],
    });
    allow(["tiktok.post.create"]);
    expect(await options()).toEqual({ targets: [] });
    expect((await upload()).status).toBe(403);
  });

  it("accepts only real JPEG bytes within the size limit", async () => {
    const res = await upload();
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ width: 800, height: 600 });
    expect((await upload(Buffer.from("<html>"))).status).toBe(400);
    expect((await upload(JPEG, "acme", "text/html")).status).toBe(400);
    const big = await upload(Buffer.alloc(10 * 1024 * 1024 + 1, 0xff));
    expect(big.status).toBe(413);
    expect(await big.json()).toEqual({ error: "PHOTO_TOO_LARGE" });
  });

  it("posts to each target through the router, passing dry_run", async () => {
    const ids = [await uploadId(), await uploadId()];
    const urls = ids.map((id) => `https://app.example.com/media/${id}`);
    const google = { account_id: "1", location_id: "2" };
    const res = await post({ photo_ids: ids, caption: " 新作です ", targets: ["instagram", "google_business_profile"], google_location: google });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: "posted" });
    expect(handleToolCall.mock.calls.map(([call]) => call.forceDryRun)).toEqual([true, true, true]);
    expect(handleToolCall.mock.calls.map(([call]) => [call.toolName, call.customer, call.args])).toEqual([
      ["instagram.post.create", "acme", { caption: "新作です", media: urls.map((url) => ({ url, type: "image" })), dry_run: true }],
      ["google_business_profile.post.create", "acme", { ...google, summary: "新作です", photo_url: urls[0], dry_run: true }],
      ["google_business_profile.photo.add", "acme", { ...google, photo_url: urls[1], dry_run: true }],
    ]);
  });

  it("reports a partial failure per target", async () => {
    handleToolCall.mockResolvedValueOnce({ ok: true, data: { media_id: "m1" } }).mockResolvedValueOnce({ ok: false, error: { code: "AUTH_EXPIRED", message: "expired" } });
    const res = await post({
      photo_ids: [await uploadId()], caption: "a", dry_run: false,
      targets: ["instagram", "google_business_profile"], google_location: { account_id: "1", location_id: "2" },
    });
    expect(handleToolCall.mock.calls[0][0]).not.toHaveProperty("forceDryRun");
    expect(await res.json()).toMatchObject({
      status: "partially_failed",
      results: [{ target: "instagram", ok: true }, { target: "google_business_profile", ok: false, error_code: "AUTH_EXPIRED" }],
    });
  });

  it("rejects other customers' photos, uncontracted targets and bad input without calling a tool", async () => {
    const mine = await uploadId();
    expect((await post({ photo_ids: [await uploadId("other")] })).status).toBe(400);
    expect((await post({ photo_ids: ["https://evil.example/x.jpg"] })).status).toBe(400);
    expect((await post({ photo_ids: [mine], dry_run: undefined })).status).toBe(400);
    expect((await post({ photo_ids: [mine], targets: ["google_business_profile"] })).status).toBe(400);
    expect((await post({ photo_ids: [mine], caption: "あ".repeat(2201) })).status).toBe(400);
    allow(["instagram.post.create"]);
    expect((await post({ photo_ids: [mine], targets: ["google_business_profile"] })).status).toBe(403);
    expect(handleToolCall).not.toHaveBeenCalled();
  });
});
