import { randomBytes } from "node:crypto";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";

/**
 * 一時メディアストア（specs/line-image-crosspost.md §4・§9）。
 * Instagram Graph APIもGBP APIも画像を公開URLで取りに来るため、LINEから受け取った画像を
 * ここに置き、interfaces/media が `GET /media/<id>` で期限付きで配信する。
 * IDは推測不能な乱数（32バイト、base64url）で、一覧・推測の手段は提供しない。
 */
const MAX_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const ID_PATTERN = /^[A-Za-z0-9_-]{43}$/;

const MediaMeta = z.object({
  customer: z.string(),
  contentType: z.string(),
  createdAt: z.string(),
  expiresAt: z.string(),
});
export type MediaMeta = z.infer<typeof MediaMeta>;

function mediaDir(): string {
  return process.env.VAIXIO_MEDIA_DIR ?? join(process.cwd(), "data", "media");
}

function paths(id: string): { data: string; meta: string } {
  if (!ID_PATTERN.test(id)) throw new Error(`invalid media id: ${id}`);
  return { data: join(mediaDir(), `${id}.bin`), meta: join(mediaDir(), `${id}.json`) };
}

export function isValidMediaId(id: string): boolean {
  return ID_PATTERN.test(id);
}

export interface SaveMediaInput {
  customer: string;
  bytes: Uint8Array;
  contentType: string;
  ttlMs: number;
}

export async function saveMedia(input: SaveMediaInput, now = new Date()): Promise<{ mediaId: string; expiresAt: Date }> {
  const mediaId = randomBytes(32).toString("base64url");
  const expiresAt = new Date(now.getTime() + Math.min(input.ttlMs, MAX_RETENTION_MS));
  const meta: MediaMeta = {
    customer: input.customer,
    contentType: input.contentType,
    createdAt: now.toISOString(),
    expiresAt: expiresAt.toISOString(),
  };
  await mkdir(mediaDir(), { recursive: true });
  const p = paths(mediaId);
  await writeFile(p.data, input.bytes);
  await writeFile(p.meta, JSON.stringify(meta), "utf8");
  return { mediaId, expiresAt };
}

async function readMeta(id: string): Promise<MediaMeta | undefined> {
  if (!isValidMediaId(id)) return undefined;
  try {
    return MediaMeta.parse(JSON.parse(await readFile(paths(id).meta, "utf8")));
  } catch {
    return undefined;
  }
}

/** 期限切れ・不明なIDは undefined（配信側は404にする）。 */
export async function readMedia(id: string, now = new Date()): Promise<{ bytes: Buffer; meta: MediaMeta } | undefined> {
  const meta = await readMeta(id);
  if (!meta || new Date(meta.expiresAt).getTime() <= now.getTime()) return undefined;
  try {
    return { bytes: await readFile(paths(id).data), meta };
  } catch {
    return undefined;
  }
}

/** 期限を変更する。作成から最長7日の上限は超えない。 */
export async function setMediaExpiry(id: string, expiresAt: Date): Promise<void> {
  const meta = await readMeta(id);
  if (!meta) return;
  const cap = new Date(meta.createdAt).getTime() + MAX_RETENTION_MS;
  const next = new Date(Math.min(expiresAt.getTime(), cap));
  await writeFile(paths(id).meta, JSON.stringify({ ...meta, expiresAt: next.toISOString() }), "utf8");
}

export async function deleteMedia(id: string): Promise<void> {
  if (!isValidMediaId(id)) return;
  const p = paths(id);
  await rm(p.data, { force: true });
  await rm(p.meta, { force: true });
}

/** 期限切れのファイルを削除し、削除件数を返す。メタデータが壊れたものも削除する。 */
export async function purgeExpiredMedia(now = new Date()): Promise<number> {
  let names: string[];
  try {
    names = await readdir(mediaDir());
  } catch {
    return 0;
  }
  const ids = new Set(names.map((n) => n.replace(/\.(bin|json)$/, "")).filter(isValidMediaId));
  let purged = 0;
  for (const id of ids) {
    const meta = await readMeta(id);
    if (!meta || new Date(meta.expiresAt).getTime() <= now.getTime()) {
      await deleteMedia(id);
      purged += 1;
    }
  }
  return purged;
}

/** Instagram/GBPに渡す公開URL。基点は VAIXIO_PUBLIC_BASE_URL（OAuthと共用）。 */
export function publicMediaUrl(id: string): string {
  const base = process.env.VAIXIO_PUBLIC_BASE_URL;
  if (!base) throw new Error("VAIXIO_PUBLIC_BASE_URL が未設定です（画像の公開URLを作れません）");
  return `${base.replace(/\/+$/, "")}/media/${id}`;
}
