# ダッシュボードからの写真投稿（Instagram・Googleビジネスプロフィール）

> 2026-12-24 作成（実装前）。

## 目的

パソコンやスマホの写真を選び、投稿文を付けて、Instagram と Google ビジネスプロフィール（GBP）へまとめて投稿する。
LINE からの投稿（`specs/line-image-crosspost.md`）と同じことを画面だけでできるようにする。
Meta のアプリ審査で「写真投稿を作って公開する」様子を見せる画面でもある。

## 仕様

### 1. 画面（`/post`）

- 契約に写真投稿と TikTok の両方があれば「写真」「TikTok動画」の切り替えを出す。片方だけなら切り替えを出さない
  （TikTok だけのお店の画面は従来と同じ）。どちらも無ければ「有効になっていません」と出す。
- 入力: 写真（1〜10枚。選んだ順に投稿。外せる）、投稿文、投稿先、Google の店舗（投稿先に GBP を選んだ時）。
- 投稿先は、契約に含まれ連携済みのものだけ選べる。未連携のものは「連携サービス」への案内を出す。
  Instagram は連携中のユーザーネームを出す。店舗が1件だけなら選んでおく。
- 「内容を確認」（dry_run）→ 確認内容を表示 →「投稿する」の2段階。入力を変えたら確認をやり直す。
- 結果は投稿先ごとに出す。一部だけ失敗したら、成功した投稿先のチェックを外し、失敗した分だけやり直せるようにする。
- 「投稿する」の途中で通信が切れた時は、投稿済みのことがあるので、先に投稿先を確かめるよう案内する（自動でやり直さない）。

### 2. 写真の変換（ブラウザ側）

- 選べるのは JPEG・PNG（iPhone の写真は、選ぶ時に端末が JPEG に変換する）。
- 送る前に JPEG に変換し、長辺を2160pxまでに縮める。Instagram が JPEG しか受け付けないため。
  この変換で撮影場所などの付帯情報（EXIF）も消える。
- 短辺が320px未満の写真は選べない。
- 縦横比が 4:5〜1.91:1 の外の写真は、Instagram で失敗することがあると警告する（自動では切り抜かない）。

### 3. 投稿先ごとの扱い

LINE からの投稿と同じ（`publishDraft` を共用する）。

- Instagram: 1枚なら通常の投稿、2枚以上はカルーセル。投稿文は空でもよい（2200文字まで）。
- GBP: 1枚目を投稿に使い、2枚目以降はお店の「写真」に追加する。投稿文が空なら、すべて「写真」に追加するだけ。1500文字まで。

### 4. API（`interfaces/dashboard-api/photo-routes.ts`、すべて Cookie 認証）

| メソッド・パス | 概要 |
|---|---|
| `GET /photo-post/options` | `{targets: [{target, connected, accountName}]}`。契約に含まれる投稿先だけ |
| `GET /photo-post/locations` | `{locations: [{accountId, locationId, name}]}`。GBP の店舗一覧 |
| `POST /photos` | body は JPEG のバイト列（`Content-Type: image/jpeg`、10MBまで）。201 `{id, width, height}` |
| `POST /photo-post` | `{photo_ids, caption, targets, google_location?, dry_run}` → `{status, results}` |

- `google_location` は `{account_id, location_id}`。
- 写真は番号（`photo_ids`）で指定する。**自分のお店がアップロードした、期限内の写真だけ**使える。任意の URL は渡せない。
- 形式は実際のバイト列で確かめる。
- 実行は必ず Router を通す（許可リスト・dry_run・入力検証・監査ログは MCP/REST と同じ）。
- `status` は `posted` / `partially_failed` / `failed`。`results` は投稿先ごとの成否。投稿先の失敗は HTTP 200 で返す。
- エラー: 契約に無い投稿先は 403 `NOT_ALLOWED`、入力の誤りは 400 `INVALID_INPUT`、大きすぎる写真は 413 `PHOTO_TOO_LARGE`。

### 5. 写真の保存

- 一時メディアストアに置き、`/media/<推測できない番号>` で投稿先に渡す（LINE の写真と同じ仕組み）。
- アップロードから24時間、投稿したら投稿から24時間で消える。

## 既知の制約・スコープ外

- 写真投稿の予約はできない（今すぐの投稿だけ）。動画、リール、ストーリーも対象外。
- 切り抜き・加工の機能は無い。

## 関連ファイル

- `interfaces/dashboard-api/photo-routes.ts`（＋test）、`interfaces/webhooks/line-publish.ts`
- `web/src/api/photos.ts`、`web/src/lib/photo-file.ts`、`web/src/components/photo/*`、`web/src/pages/PostPage.tsx`
- `e2e/photo-post.spec.ts`
