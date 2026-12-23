import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { sniffImage } from "./image-info.js";
import {
  deleteMedia,
  isValidMediaId,
  publicMediaUrl,
  purgeExpiredMedia,
  readMedia,
  saveMedia,
  setMediaExpiry,
} from "./media-store.js";

/** 幅w×高さhの最小限のPNGヘッダ（IHDRまで）。 */
function pngHeader(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(33);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
}

/** SOF0にサイズを持つ最小限のJPEG（APP0の後にSOF0）。 */
function jpegHeader(width: number, height: number): Uint8Array {
  return new Uint8Array([
    0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00,
    0xff, 0xc0, 0x00, 0x11, 0x08, height >> 8, height & 0xff, width >> 8, width & 0xff, 0x03, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  ]);
}

describe("image-info", () => {
  it("detects PNG size", () => {
    expect(sniffImage(pngHeader(1080, 1350))).toEqual({ contentType: "image/png", width: 1080, height: 1350 });
  });
  it("detects JPEG size from the SOF marker", () => {
    expect(sniffImage(jpegHeader(1920, 1080))).toEqual({ contentType: "image/jpeg", width: 1920, height: 1080 });
  });
  it("rejects other formats", () => {
    expect(sniffImage(new TextEncoder().encode("GIF89a......"))).toBeUndefined();
  });
});

describe("media-store", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "vaixio-media-"));
    process.env.VAIXIO_MEDIA_DIR = dir;
    process.env.VAIXIO_PUBLIC_BASE_URL = "https://vaixio.example.com/";
  });
  afterEach(async () => {
    delete process.env.VAIXIO_MEDIA_DIR;
    delete process.env.VAIXIO_PUBLIC_BASE_URL;
    await rm(dir, { recursive: true, force: true });
  });

  it("saves and serves media until it expires, with an unguessable id", async () => {
    const now = new Date("2026-12-19T00:00:00Z");
    const { mediaId, expiresAt } = await saveMedia({ customer: "c", bytes: pngHeader(1, 1), contentType: "image/png", ttlMs: 60_000 }, now);
    expect(isValidMediaId(mediaId)).toBe(true);
    expect(expiresAt.toISOString()).toBe("2026-12-19T00:01:00.000Z");
    expect(publicMediaUrl(mediaId)).toBe(`https://vaixio.example.com/media/${mediaId}`);

    const found = await readMedia(mediaId, now);
    expect(found?.meta.contentType).toBe("image/png");
    expect(await readMedia(mediaId, new Date("2026-12-19T00:01:00Z"))).toBeUndefined();
  });

  it("caps retention at 7 days even when asked for longer", async () => {
    const now = new Date();
    const { mediaId, expiresAt } = await saveMedia({ customer: "c", bytes: pngHeader(1, 1), contentType: "image/png", ttlMs: 30 * 86_400_000 }, now);
    expect(expiresAt.getTime() - now.getTime()).toBe(7 * 86_400_000);
    await setMediaExpiry(mediaId, new Date(now.getTime() + 30 * 86_400_000));
    expect(await readMedia(mediaId, new Date(now.getTime() + 7 * 86_400_000 + 1))).toBeUndefined();
  });

  it("returns undefined for unknown or malformed ids (no path traversal)", async () => {
    expect(await readMedia("../../etc/passwd")).toBeUndefined();
    expect(await readMedia("A".repeat(43))).toBeUndefined();
  });

  it("purges only expired files and deletes on request", async () => {
    const now = new Date();
    const keep = await saveMedia({ customer: "c", bytes: pngHeader(1, 1), contentType: "image/png", ttlMs: 3_600_000 }, now);
    await saveMedia({ customer: "c", bytes: pngHeader(1, 1), contentType: "image/png", ttlMs: 1_000 }, now);
    expect(await purgeExpiredMedia(new Date(now.getTime() + 2_000))).toBe(1);
    expect((await readdir(dir)).length).toBe(2);
    await deleteMedia(keep.mediaId);
    expect(await readdir(dir)).toEqual([]);
  });
});
