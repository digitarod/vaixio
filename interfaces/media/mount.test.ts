import { mkdtemp, rm } from "node:fs/promises";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import express from "express";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { saveMedia } from "../../core/media/media-store.js";
import { mountMedia } from "./mount.js";

describe("GET /media/:id", () => {
  let server: Server;
  let baseUrl: string;
  let dir: string;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "vaixio-media-route-"));
    process.env.VAIXIO_MEDIA_DIR = dir;
    const app = express();
    mountMedia(app);
    await new Promise<void>((resolve) => {
      server = app.listen(0, () => resolve());
    });
    const address = server.address();
    if (address && typeof address === "object") baseUrl = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
    delete process.env.VAIXIO_MEDIA_DIR;
    await rm(dir, { recursive: true, force: true });
  });

  it("serves stored media with no-store and noindex headers", async () => {
    const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
    const { mediaId } = await saveMedia({ customer: "c", bytes, contentType: "image/jpeg", ttlMs: 60_000 });
    const res = await fetch(`${baseUrl}/media/${mediaId}`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/jpeg");
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(res.headers.get("x-robots-tag")).toBe("noindex");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(bytes);
  });

  it("returns 404 for expired, unknown and malformed ids", async () => {
    const { mediaId } = await saveMedia({ customer: "c", bytes: new Uint8Array([1]), contentType: "image/jpeg", ttlMs: 1 });
    await new Promise((r) => setTimeout(r, 5));
    expect((await fetch(`${baseUrl}/media/${mediaId}`)).status).toBe(404);
    expect((await fetch(`${baseUrl}/media/${"A".repeat(43)}`)).status).toBe(404);
    expect((await fetch(`${baseUrl}/media/..%2F..%2Fsecret`)).status).toBe(404);
  });
});
