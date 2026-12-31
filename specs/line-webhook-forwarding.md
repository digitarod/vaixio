# LINEの通知をほかのサービスへ転送する

関連: `specs/dashboard-line-settings.md`（キーの登録・画面）、`specs/line-image-crosspost.md`（写真投稿）

## 目的

LINE公式アカウントに登録できるWebhook URLは1つだけなので、チャットボットや予約システムと一緒に使えない。
LINEにはVAIXIOだけを登録し、VAIXIOが受け取った通知を、お店が決めた複数のサービスへ転送する。

## 仕様

### 1. 転送先

- 1つのお店につき最大5件。画面（`/line`の「ほかのサービスへの転送」）で追加・変更・停止・削除する。
- 項目: 名前、URL、転送する通知の種類（1つ以上）、スタッフの通知も送るか（既定は送らない）、有効/停止。
- 種類:

| 種類 | LINEのイベント |
|---|---|
| `message` メッセージ | `message`・`unsend` |
| `postback` ボタン操作 | `postback` |
| `friend` 友だち追加・ブロック | `follow`・`unfollow` |
| `other` その他 | 上記以外（グループ参加、ビーコンなど。LINEが今後追加する種類も含む） |

- 画面でキーを登録したお店だけが使える（`config.yaml`方式では使えない）。写真の投稿先を選んでいなくても使える。

### 2. 何を送るか

- 署名を検証できた通知だけを、`POST`で送る。`Content-Type: application/json; charset=utf-8`と`X-Line-Signature`を付ける。
- 全部のイベントが対象なら、LINEから届いた本文と署名を**1バイトも変えずに**送る。
- 一部だけが対象なら、`events`を対象だけにした本文を作り、同じチャネルシークレットで署名し直す。
  どちらの場合も、転送先は今のLINEの設定（チャネルシークレット）のままで検証できる。
- 対象のイベントが無い通知（LINEの「検証」ボタンを含む）は送らない。
- **登録済みスタッフの通知は既定で送らない。** 返信に使う`replyToken`は1回しか使えず、写真投稿のやり取りに
  転送先も返信すると、どちらかが失敗するため。スタッフ登録の「登録 <コード>」も同じ扱い。
- それ以外の方の通知にVAIXIOは返信しないので、転送先がそのまま返信できる。

### 3. 送り方と失敗した時

- LINEへの200応答を返した後に、転送先ごとに独立して送る。1つの転送先の遅れや障害は、ほかの転送先・写真投稿・
  LINEへの応答に影響しない。
- 2xx以外は失敗。つながらない・10秒以内に応答が無い・429・5xxなら、2秒後と10秒後に送り直す（最大3回）。
  それ以外（4xx・リダイレクト）は送り直さない。リダイレクトは追わない。
- 送り直しで同じ通知が2回届くことがある。転送先は`webhookEventId`で重複を判定できる（LINE自身の再送と同じ）。
- 応答待ちと送り直し待ちが1つの転送先で50件になったら、それ以上は送らず失敗にする。
- 通知の内容は保存しない。サーバーの再起動中に送り直し待ちだった分は失われる。
- 画面には直近の結果（成否・理由・日時）だけを出す。ログにはURLと本文を出さない（URLに秘密の値が入ることがある）。

### 4. 転送先URLの制限

保存する時に確かめ、不正なら`LINE_FORWARD_URL_INVALID`。

- `https`・標準ポート（443）・ドメイン名のみ。IPアドレス、ユーザー名やパスワード付き、`localhost`・`.local`・`.internal`は不可。
- VAIXIO自身のドメインは不可（転送が輪になるのを防ぐ）。
- 送る時にも、名前解決の結果が内部向けのアドレスなら接続しない（ドメインの向き先を後から変えられても届かない）。

### 5. 別のサービスから切り替える時

LINEに別のWebhook URLが登録済みの場合（`LINE_WEBHOOK_IN_USE`）、画面は次から選ばせる。

1. **今のサービスにも転送する**: VAIXIOに切り替え、元のURLを転送先に加える（全種類・スタッフの通知は送らない）。
   先に転送先を保存してからLINEのURLを変えるので、切り替えの途中で通知が抜けない。
   元のURLが§4に合わない時や上限の時は、何も変えずにエラーを返す。
2. VAIXIOだけに切り替える
3. やめる

連携を解除すると転送先も消え、転送も止まる。LINE側のURLは元に戻らないため、画面でその旨を案内する。

### 6. API（ログイン必須。対象は常にログイン中の顧客。写真投稿と同じ契約が必要）

| エンドポイント | 内容 |
|---|---|
| `POST /dashboard-api/line/destinations` | `{name, url, kinds, include_staff, enabled}` → 201 |
| `PUT /dashboard-api/line/destinations/:id` | 同じ形で置き換える |
| `DELETE /dashboard-api/line/destinations/:id` | 204 |
| `POST /dashboard-api/line/destinations/:id/test` | 空のイベントを署名付きで1回送り、`{ok, detail}`を返す |

- 追加・変更は`GET /dashboard-api/line`と同じ形を返す。`GET`には`destinations: [{id, name, url, kinds, includeStaff, enabled, last: {ok, detail, at} | null}]`が加わる。
- `PUT /dashboard-api/line/connection`に`keep_existing`（真偽値。`replace_webhook`と一緒に使う）が加わる。
- `detail`: `http_<番号>` / `timeout` / `unreachable` / `blocked_address` / `busy`。
- エラー: `LINE_FORWARD_URL_INVALID`は400、`LINE_FORWARD_LIMIT`・`LINE_FORWARD_DUPLICATE`は409、`LINE_FORWARD_NOT_FOUND`は404。

## 既知の制約・スコープ外

- 転送先からの返信は、転送先が自分のアクセストークンでLINEへ直接送る。VAIXIOは中継しない。
- 転送先に「LINEからの直接の通知しか受けない」制限（送信元の確認など）があると使えない。
- 送る条件に、メッセージの文面や送信者を指定することはできない。
- `LINE_FORWARD_ALLOW_LOCAL=1`は自動テスト用に`http://127.0.0.1`への転送を許す環境変数。本番では設定しない。

## 関連ファイル

- `core/db/schema.ts`の`lineDestinations` / `core/db/repositories/line-destinations.ts`（core変更）
- `interfaces/line/forward-target.ts`（URLの確認と送信）/ `interfaces/webhooks/line-forward.ts`（選別・署名・送り直し）
- `interfaces/dashboard-api/line-destinations.ts` / `web/src/components/line/LineDestinationsCard.tsx`
