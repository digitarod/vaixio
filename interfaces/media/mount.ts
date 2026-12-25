import type { Express } from "express";
import { readMedia } from "../../core/media/media-store.js";
import { findVideo } from "./video-store.js";

/**
 * 一時メディアの配信 `GET /media/<id>`（specs/line-image-crosspost.md §4）。
 * Instagram/GBPが画像を取りに来るための公開URL。認証は無く、推測不能なIDと期限で守る。
 * 期限切れ・不明なIDはどちらも404（存在を区別しない）。
 */
export function mountMedia(app: Express): void {
  app.get("/media/:id", async (req, res) => {
    const found = await readMedia(req.params.id);
    if (!found) {
      res.status(404).send("not found");
      return;
    }
    res.setHeader("Content-Type", found.meta.contentType);
    res.setHeader("Content-Length", String(found.bytes.byteLength));
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("X-Robots-Tag", "noindex");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.status(200).end(found.bytes);
  });

  // 画面で選んだ動画（specs/dashboard-post.md）。大きいのでファイルから流し、途中からの取得（Range）にも応える。
  // 末尾のファイル名は予約一覧などで人が見分けるためのもので、照合しない。
  // 本番の app は Express 5（MCP SDK が作る）で、省略可能な ":name?" が使えないため2つ並べる。
  app.get(["/media/video/:id", "/media/video/:id/:name"], async (req, res) => {
    const found = await findVideo(req.params.id);
    if (!found) {
      res.status(404).send("not found");
      return;
    }
    const headers = {
      "Content-Type": found.contentType,
      "Cache-Control": "private, no-store",
      "X-Robots-Tag": "noindex",
      "X-Content-Type-Options": "nosniff",
    };
    res.sendFile(found.path, { headers, cacheControl: false, dotfiles: "allow" }, (err) => {
      if (err && !res.headersSent) res.status(404).send("not found");
    });
  });
}
