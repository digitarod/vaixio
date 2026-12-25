# ダッシュボードからの投稿・予約投稿（投稿画面）

> 2026-12-03 実装と同じPRで作成（仕様駆動開発）。

## 目的

これまで投稿はAIエージェント（MCP/REST）経由でしかできなかった。顧客の担当者が
ダッシュボードの画面から、動画URLを指定して TikTok に「今すぐ」または「日時を指定して（予約）」
投稿できるようにする。予約の一覧確認・取り消しも同じ画面で行う。

## 仕様

### 統治（ガバナンス）はMCP/RESTと完全に同じ

- ダッシュボードからのツール実行は必ず `core/router` の `Router.handleToolCall` を通す。
  したがって `allowed_tools`・`confirm_policy.destructive: dry_run_first`（dry_run必須）・
  入力スキーマ検証・エラー分類・監査ログ（ダッシュボードの「実行履歴」に出る）がそのまま効く。
- 呼び出し元の顧客はダッシュボードのセッション（Cookie）から決まる。リクエストで顧客を指定させない。
- ダッシュボードから呼べるツールは次の許可リストに限る（診断系 `vaixio.replay` 等は画面から呼ばせない）:
  `tiktok.creator.info` / `tiktok.post.create` / `tiktok.post.status` /
  `instagram.post.create` / `vaixio.post.schedule` / `vaixio.post.schedule.list` / `vaixio.post.schedule.cancel`。
  さらに顧客の `allowed_tools` に無いものは呼べない（Router が `NOT_ALLOWED` を返す）。

### エンドポイント（`interfaces/dashboard-api/tool-routes.ts`）

| メソッド・パス | 認証 | 概要 |
|---|---|---|
| `GET /dashboard-api/tools` | Cookie | `{tools: string[]}`。上記許可リストのうち、この顧客の `allowed_tools` に含まれるもの |
| `POST /dashboard-api/tools/:toolName` | Cookie | body をそのままツール引数として Router で実行。成功は200 `{ok:true, data, trace_id}` |

- 許可リスト外の `toolName` は 404 `{error: "TOOL_NOT_AVAILABLE"}`（Router を呼ばない）。
- ツールのエラーは REST と同じHTTPステータス対応（AUTH_EXPIRED=401, RATE_LIMITED=429, INVALID_INPUT=400,
  UPSTREAM_DOWN=503, NOT_ALLOWED=403, UNKNOWN=500）で
  `{error: <taxonomyコード>, message, hint, trace_id}` を返す。画面は `message` と `hint` をそのまま表示する。
- CSRF: セッションCookieは SameSite=Lax、かつ body は `application/json` のみ解釈するため、
  他サイトのフォーム送信ではツールは実行されない。

### 投稿画面（`/post`、ナビ「投稿」）

- 連携済みTikTokアカウント名（`tiktok.creator.info`）を表示する。未連携なら連携ページへの案内を出す。
  顧客の `allowed_tools` に `tiktok.post.create` が無ければ「この契約では投稿機能が有効になっていません」と表示する。
- 入力: 動画（必須。ファイルを選ぶか、URLを指定する。「動画ファイルの選択」を参照）/ 投稿方法（下書きとしてTikTokアプリへ送る=inbox・直接投稿=direct）/
  キャプション / 公開範囲（directのみ。`creator.info` の選択肢から選ぶ、既定値なし）/
  予約日時（任意。空なら今すぐ）。
- 2段階で実行する:
  1. 「内容を確認」: `dry_run: true` で呼び、送信先アカウント・投稿方法・公開範囲・注意事項（notes）・
     予約時刻をプレビュー表示する。TikTokには何も送らない／予約は登録しない。
  2. 「投稿する」または「予約する」: 同じ内容を `dry_run: false` で実行する。
     入力を変更したらプレビューは破棄し、もう一度確認が必要。
- TikTokのContent Sharing Guidelines（Direct Postのアプリ審査要件）に合わせる:
  - 投稿先アカウントのアイコン・ニックネーム・ユーザー名を表示する（`tiktok.creator.info`）。
  - 動画を選ぶかURLを入力したら `<video>` で動画そのものをプレビューする。`maxVideoPostDurationSec` を超える長さなら警告する。
  - 直接投稿では、公開範囲は既定値なしでユーザーが選ぶ。
  - 直接投稿では「コメント／デュエット／スティッチを許可」をチェックボックスで選ぶ。**既定はすべてOFF**。
    `creator.info` で無効なものは選べなくする。OFFは `disable_*: true` として送る。
  - 直接投稿では「商業目的のコンテンツです」の申告（既定OFF）。ONなら「あなたのブランド」（`brand_organic_toggle`、
    「プロモーションコンテンツ」ラベル）／「ブランドコンテンツ」（`brand_content_toggle`、「有料パートナーシップ」ラベル）の
    少なくとも一方が必須。ONで種類が未選択のあいだは確認・投稿ボタンを押せなくし、ホバーで
    「自分の宣伝か、第三者の宣伝か（または両方か）を選ぶ必要があります。」を出す。
    ブランドコンテンツは公開範囲「自分のみ」と両立しない（選べなくし、「ブランドコンテンツは非公開（自分のみ）に
    設定できません。」と理由を出す）。
  - 動画プレビューで読み取った長さが `creator.info` の `max_video_post_duration_sec` を超える場合は、
    確認・投稿ボタンを押せなくする（長さが読めない場合はTikTok側の検証に任せる）。
  - 直接投稿の確認後、投稿ボタンの直前に同意文言を出す（音楽利用確認。ブランドコンテンツなら
    ブランドコンテンツポリシーも）。TikTokの規約ページへのリンク付き。
  - 下書き（inbox）では上記の設定はTikTokアプリ側で行うため出さない。
- 予約日時がある場合は `vaixio.post.schedule`（`tool_name: tiktok.post.create`）を使う。
  日時はブラウザの現地時刻で入力し、ISO8601（UTC）に変換して送る。
- 今すぐ投稿した場合は `publish_id` と、反映まで数分かかることがある旨を表示する。状態（`tiktok.post.status`）は
  完了（`PUBLISH_COMPLETE` / `SEND_TO_USER_INBOX`）か失敗になるまで5秒ごとに自動で問い合わせる（最大約3分）。
  手動の「状態を確認」ボタンも出す。
- 画面下部に予約一覧（`vaixio.post.schedule.list`）を表示し、`pending` の予約は取り消せる
  （`vaixio.post.schedule.cancel`）。

### 動画ファイルの選択（2026-12-25 追加）

お店が自分のパソコンやスマホの動画を選んで投稿できるようにする。TikTokは確認済みドメインのURLからしか動画を
取りに来ないため、VAIXIOが一時的に公開し、そのURLをこれまでと同じツールに渡す。

- 契約に TikTok があり、サーバーに `VAIXIO_VIDEO_BASE_URL` が設定され、それが `TIKTOK_MEDIA_URL_PREFIXES` に
  含まれる時だけ使える。使えない時は従来のURL入力だけを出す。使える時も「URLで指定する」に切り替えられる。
- 選べるのは MP4 と MOV、200MBまで。中身の先頭を見て形式を確かめる。動画の変換・加工はしない。
- 5MBずつに分けて送り、進み具合を出す。途中で通信が切れたら、その部分だけ自動でやり直す。
- 選んだ直後から、手元のファイルでプレビューする。送り終わるまで「内容を確認」は押せない。
- 1つのお店が同時に置ける動画は合計3GBまで。

| メソッド・パス（Cookie認証） | 概要 |
|---|---|
| `GET /dashboard-api/videos/options` | `{enabled, maxBytes}` |
| `POST /dashboard-api/videos` | `{name, size}` → 201 `{id}`。受け取りの開始 |
| `PUT /dashboard-api/videos/:id?offset=<バイト位置>` | body は動画の一部（`application/octet-stream`、8MBまで）→ `{received, url?}`。全部届いたら `url` を返す |

- 受け取り済みの部分をもう一度送っても成功にする（二重には書かない）。位置が飛んでいたら 409 `VIDEO_OFFSET_MISMATCH`。
- 他のお店の動画・不明な番号は 404 `NOT_FOUND`。大きすぎる 413 `VIDEO_TOO_LARGE`、合計の上限 409 `VIDEO_STORAGE_FULL`、
  形式違い 400 `VIDEO_UNSUPPORTED`、契約に無い・未設定 403 `NOT_ALLOWED`。
- 公開URLは `<VAIXIO_VIDEO_BASE_URL>/media/video/<推測できない番号>/<ファイル名>`。認証は無く、送り終わった動画だけを返す。
- 保存期間: 受け取り開始からおよそ24時間。予約に使われている間は消さず、予約の実行・取り消しからおよそ24時間で消す
  （1時間おきの後片付け。予約を確認できない時は消さない）。

## 既知の制約・スコープ外

- このspecは TikTok の動画投稿。写真を Instagram・Google へ投稿する画面は `specs/dashboard-photo-post.md`。
- URLで指定する場合は、TikTokが取りに行ける公開URL（`TIKTOK_MEDIA_URL_PREFIXES` 配下、
  TikTokで所有確認済みのドメイン）に限る。
- 繰り返し予約（毎日2回など）は無い（`specs/scheduled-posts.md` と同じ制約）。
- TikTokアプリが監査前の間、direct は投稿先アカウントが非公開アカウントでないと
  TikTokに拒否される（`unaudited_client_can_only_post_to_private_accounts`）。

## 関連ファイル

- `interfaces/dashboard-api/tool-routes.ts` / `tool-routes.test.ts`
- `interfaces/dashboard-api/video-routes.ts`、`interfaces/media/video-store.ts` / `mount.ts`、`interfaces/scheduler/media-cleanup-job.ts`
- `interfaces/dashboard-api/session.ts`（Cookieセッションの共通部品）
- `web/src/pages/PostPage.tsx`、`web/src/components/post/*`、`web/src/api/tools.ts`
- `e2e/dashboard.spec.ts`
