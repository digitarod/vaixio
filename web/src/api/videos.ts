import { ApiError, request } from "./client";
import { translateApiError } from "../lib/errorMessages";

/** 動画ファイルの受け渡し（specs/dashboard-post.md「動画ファイルの選択」）。 */
const CHUNK_BYTES = 5 * 1024 * 1024;
const RETRY_DELAYS_MS = [1000, 3000, 8000];

export interface VideoOptions {
  enabled: boolean;
  maxBytes: number;
}

export function fetchVideoOptions(): Promise<VideoOptions> {
  return request("/videos/options");
}

/** 分けて送り、TikTokに渡す公開URLを返す。通信の失敗は、その部分だけやり直す。 */
export async function uploadVideo(file: File, onProgress: (ratio: number) => void, signal: AbortSignal): Promise<string> {
  const { id } = await request<{ id: string }>("/videos", {
    method: "POST",
    body: JSON.stringify({ name: file.name.slice(-200), size: file.size }),
    signal,
  });
  for (let offset = 0; ; offset += CHUNK_BYTES) {
    const { received, url } = await sendChunk(id, offset, file.slice(offset, offset + CHUNK_BYTES), signal);
    onProgress(received / file.size);
    if (url) return url;
    if (offset + CHUNK_BYTES >= file.size) throw new Error("upload did not complete");
  }
}

async function sendChunk(id: string, offset: number, chunk: Blob, signal: AbortSignal): Promise<{ received: number; url?: string }> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await request(`/videos/${id}?offset=${offset}`, {
        method: "PUT",
        headers: { "Content-Type": "application/octet-stream" },
        body: chunk,
        signal,
      });
    } catch (err) {
      const retriable = !(err instanceof ApiError) || err.status >= 500;
      if (signal.aborted || !retriable || attempt >= RETRY_DELAYS_MS.length) throw err;
      await new Promise((resolve) => setTimeout(resolve, RETRY_DELAYS_MS[attempt]));
    }
  }
}

export function describeVideoError(err: unknown): string {
  return err instanceof ApiError ? translateApiError(err.code) : "動画を送れませんでした。通信状況を確認して、もう一度選んでください";
}
