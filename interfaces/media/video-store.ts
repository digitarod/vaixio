import { randomBytes } from "node:crypto";
import { mkdir, open, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";

/**
 * 画面で選んだ動画の一時置き場（specs/dashboard-post.md「動画ファイルの選択」）。
 * 写真用の core/media/media-store.ts と違い、数百MBを扱うので、分割して受け取りファイルに直接書く。
 */
const ID_PATTERN = /^[A-Za-z0-9_-]{43}$/;
export const VIDEO_ID_IN_URL = /\/media\/video\/([A-Za-z0-9_-]{43})(?:\/|$)/;
export const VIDEO_RETENTION_MS = 24 * 60 * 60 * 1000;
export const VIDEO_MAX_BYTES = 200 * 1024 * 1024;
export const VIDEO_CUSTOMER_MAX_BYTES = 3 * 1024 * 1024 * 1024;

const VideoMeta = z.object({
  customer: z.string(),
  name: z.string(),
  size: z.number().int().positive(),
  received: z.number().int().min(0),
  contentType: z.enum(["video/mp4", "video/quicktime"]),
  keepUntil: z.string(),
});
export type VideoMeta = z.infer<typeof VideoMeta>;

export type VideoErrorCode = "VIDEO_TOO_LARGE" | "VIDEO_STORAGE_FULL" | "VIDEO_UNSUPPORTED" | "VIDEO_OFFSET_MISMATCH" | "NOT_FOUND";
export class VideoError extends Error {
  constructor(readonly code: VideoErrorCode) {
    super(code);
  }
}

function videoDir(): string {
  return join(process.env.VAIXIO_MEDIA_DIR ?? join(process.cwd(), "data", "media"), "videos");
}
const dataPath = (id: string): string => join(videoDir(), `${id}.bin`);
const metaPath = (id: string): string => join(videoDir(), `${id}.json`);

async function readMeta(id: string): Promise<VideoMeta | undefined> {
  if (!ID_PATTERN.test(id)) return undefined;
  try {
    return VideoMeta.parse(JSON.parse(await readFile(metaPath(id), "utf8")));
  } catch {
    return undefined;
  }
}
const writeMeta = (id: string, meta: VideoMeta): Promise<void> => writeFile(metaPath(id), JSON.stringify(meta), "utf8");

async function listIds(): Promise<string[]> {
  try {
    const names = await readdir(videoDir());
    return [...new Set(names.map((name) => name.replace(/\.(bin|json)$/, "")))].filter((id) => ID_PATTERN.test(id));
  } catch {
    return [];
  }
}

/** 同じ動画・同じお店への書き込みを1本ずつにする（VPS単一インスタンス前提）。 */
const locks = new Map<string, Promise<unknown>>();
function serialize<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const next = (locks.get(key) ?? Promise.resolve()).then(fn, fn);
  const tail = next.catch(() => undefined);
  locks.set(key, tail);
  void tail.then(() => {
    if (locks.get(key) === tail) locks.delete(key);
  });
  return next;
}

export function createVideo(input: { customer: string; name: string; size: number }, now = new Date()): Promise<string> {
  return serialize(`customer:${input.customer}`, async () => {
    if (input.size > VIDEO_MAX_BYTES) throw new VideoError("VIDEO_TOO_LARGE");
    const metas = await Promise.all((await listIds()).map(readMeta));
    const used = metas.reduce((sum, meta) => sum + (meta?.customer === input.customer ? meta.size : 0), 0);
    if (used + input.size > VIDEO_CUSTOMER_MAX_BYTES) throw new VideoError("VIDEO_STORAGE_FULL");

    const id = randomBytes(32).toString("base64url");
    await mkdir(videoDir(), { recursive: true });
    await writeFile(dataPath(id), "");
    await writeMeta(id, {
      ...input,
      received: 0,
      contentType: "video/mp4",
      keepUntil: new Date(now.getTime() + VIDEO_RETENTION_MS).toISOString(),
    });
    return id;
  });
}

/** 動画の一部を書き込む。通信のやり直しで同じ部分が届いても、二重には書かない。 */
export function appendVideo(id: string, customer: string, offset: number, bytes: Uint8Array): Promise<VideoMeta> {
  return serialize(`video:${id}`, async () => {
    const meta = await readMeta(id);
    if (!meta || meta.customer !== customer) throw new VideoError("NOT_FOUND");
    const end = offset + bytes.byteLength;
    if (end > meta.size) throw new VideoError("VIDEO_TOO_LARGE");
    if (end <= meta.received) return meta;
    if (offset !== meta.received) throw new VideoError("VIDEO_OFFSET_MISMATCH");

    const contentType = offset === 0 ? sniffVideo(bytes) : meta.contentType;
    if (!contentType) {
      await deleteVideo(id);
      throw new VideoError("VIDEO_UNSUPPORTED");
    }
    const file = await open(dataPath(id), "r+");
    try {
      for (let done = 0; done < bytes.byteLength; ) {
        done += (await file.write(bytes, done, bytes.byteLength - done, offset + done)).bytesWritten;
      }
    } finally {
      await file.close();
    }
    const next: VideoMeta = { ...meta, contentType, received: end };
    await writeMeta(id, next);
    return next;
  });
}

/** 先頭の ftyp を見て MP4 / MOV を判定する。同じ入れ物を使う写真（HEIC等）と音声は受け付けない。 */
function sniffVideo(bytes: Uint8Array): VideoMeta["contentType"] | undefined {
  const head = Buffer.from(bytes.subarray(4, 12)).toString("latin1");
  if (!head.startsWith("ftyp")) return undefined;
  const brand = head.slice(4);
  if (/^(hei|hev|mif|msf|avi|M4A|M4B)/.test(brand)) return undefined;
  return brand === "qt  " ? "video/quicktime" : "video/mp4";
}

/** 配信できる動画（全部届いたもの）。それ以外は undefined。 */
export async function findVideo(id: string): Promise<{ path: string; contentType: string } | undefined> {
  const meta = await readMeta(id);
  return meta && meta.received === meta.size ? { path: dataPath(id), contentType: meta.contentType } : undefined;
}

/** 動画を一時公開できる設定なら、その基点。TikTokの確認済みドメインに含まれない時は使わない。 */
export function videoBaseUrl(): string | undefined {
  const base = process.env.VAIXIO_VIDEO_BASE_URL?.trim().replace(/\/+$/, "");
  if (!base) return undefined;
  const prefixes = (process.env.TIKTOK_MEDIA_URL_PREFIXES ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  return prefixes.some((prefix) => `${base}/media/video/`.startsWith(prefix)) ? base : undefined;
}

/** 使用中の動画の期限を延ばしてから、期限切れを消す。消した件数を返す。 */
export async function purgeVideos(inUse: ReadonlySet<string>, now = new Date()): Promise<number> {
  let purged = 0;
  for (const id of await listIds()) {
    await serialize(`video:${id}`, async () => {
      const meta = await readMeta(id);
      if (meta && inUse.has(id)) {
        await writeMeta(id, { ...meta, keepUntil: new Date(now.getTime() + VIDEO_RETENTION_MS).toISOString() });
      } else if (!meta || new Date(meta.keepUntil).getTime() <= now.getTime()) {
        await deleteVideo(id);
        purged += 1;
      }
    });
  }
  return purged;
}

async function deleteVideo(id: string): Promise<void> {
  await rm(dataPath(id), { force: true });
  await rm(metaPath(id), { force: true });
}
