/**
 * 画像バイト列の先頭を見て形式と縦横サイズを判定する（外部ライブラリ無し）。
 * LINEから取得した画像をInstagram/GBPに渡す前に、形式の検証とアスペクト比の警告に使う
 * （specs/line-image-crosspost.md §4・§5）。対応はJPEG/PNGのみ。
 */
export interface ImageInfo {
  contentType: "image/jpeg" | "image/png";
  width?: number;
  height?: number;
}

export function sniffImage(bytes: Uint8Array): ImageInfo | undefined {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return { contentType: "image/png", ...pngSize(bytes) };
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { contentType: "image/jpeg", ...jpegSize(bytes) };
  }
  return undefined;
}

function pngSize(bytes: Uint8Array): { width?: number; height?: number } {
  if (bytes.length < 24) return {};
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

/** SOFn（0xC0〜0xCF、ただしDHT/JPG/DACを除く）マーカーからサイズを読む。 */
function jpegSize(bytes: Uint8Array): { width?: number; height?: number } {
  let offset = 2;
  while (offset + 9 < bytes.length) {
    if (bytes[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    const marker = bytes[offset + 1];
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0xff) {
      offset += marker === 0xff ? 1 : 2;
      continue;
    }
    const length = (bytes[offset + 2] << 8) | bytes[offset + 3];
    const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isSof) {
      const height = (bytes[offset + 5] << 8) | bytes[offset + 6];
      const width = (bytes[offset + 7] << 8) | bytes[offset + 8];
      return { width, height };
    }
    offset += 2 + length;
  }
  return {};
}
