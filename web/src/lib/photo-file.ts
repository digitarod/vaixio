/**
 * 選んだ写真を、投稿先が受け付ける形にそろえる（specs/dashboard-photo-post.md §2）。
 * InstagramはJPEGしか受け付けない。描き直すことで撮影場所などの付帯情報（EXIF）も消える。
 */
const MAX_EDGE = 2160;
const MIN_SHORT_EDGE = 320;
const JPEG_QUALITY = 0.9;

export class PhotoFileError extends Error {}

export interface PreparedPhoto {
  blob: Blob;
  width: number;
  height: number;
}

export async function preparePhoto(file: File): Promise<PreparedPhoto> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new PhotoFileError(`「${file.name}」を読み取れませんでした。JPEGかPNGの写真を選んでください`);
  }
  try {
    if (Math.min(bitmap.width, bitmap.height) < MIN_SHORT_EDGE) {
      throw new PhotoFileError(`「${file.name}」は小さすぎます。短い辺が${MIN_SHORT_EDGE}px以上の写真を選んでください`);
    }
    const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const context = canvas.getContext("2d");
    if (!context) throw new PhotoFileError("写真を変換できませんでした。別のブラウザでお試しください");
    // JPEGには透明が無いので、PNGの透明な部分は白にする。
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", JPEG_QUALITY));
    if (!blob) throw new PhotoFileError(`「${file.name}」を変換できませんでした`);
    return { blob, width: canvas.width, height: canvas.height };
  } finally {
    bitmap.close();
  }
}

/** Instagramのフィード投稿が受け付ける縦横比（4:5〜1.91:1）か。端数の丸めは許す。 */
export function fitsInstagram({ width, height }: { width: number; height: number }): boolean {
  const ratio = width / height;
  return ratio >= 0.8 - 0.005 && ratio <= 1.91 + 0.005;
}
