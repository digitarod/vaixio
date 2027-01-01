# LINEで受け取った画像をInstagram・Googleビジネスプロフィールへ投稿する

> 実装前に書いた仕様（仕様駆動開発、CLAUDE.md §13）。実装中に判明した差分は実装後に本ファイルへ反映すること。
> 判断ポイントは2026-12-19にユーザー確認済み: 投稿前にLINE上で確認する／GBPは2枚目以降を「写真」に追加する／
> 対象チャネルのWebhookは他システムで使っていない。

## 目的

顧客ヒアリングより: 店舗スタッフがLINE公式アカウント（Messaging API）に写真を送るだけで、
その写真がInstagramとGoogleビジネスプロフィール（GBP）に投稿されるようにしたい。
スタッフはSNSの管理画面を開かず、普段使っているLINEだけで発信が完結する。

複数枚まとめて送った写真は1つの投稿にまとめる（Instagramはカルーセル投稿）。

## 全体の流れ

```
スタッフ ──画像(1〜10枚)──▶ LINE公式アカウント ──Webhook──▶ POST /webhooks/line/<customer>
                                                              │ 署名検証・送信者チェック
                                                              ▼
                                               下書き(line_post_drafts)に画像を追加
                                               画像は line.content.save で取得→一時公開URL化
                                                              │
スタッフ ◀──「投稿文を送ってください」───────────────────────────┘
スタッフ ──テキスト──▶ 下書きのキャプションになる
スタッフ ◀──確認メッセージ（[投稿する] [やめる] ボタン）
スタッフ ──[投稿する]──▶ Router経由で instagram.post.create / google_business_profile.post.create
スタッフ ◀──結果（成功・失敗をプラットフォームごとに）
```

## 仕様

### 1. 顧客設定（`customers/<name>/config.yaml`）

> お客様はダッシュボードの「LINE設定」で同じ設定ができ、そちらが優先される（`specs/dashboard-line-settings.md`）。
> 以下は画面を使わない従来方式。

`CustomerConfig`に任意の`line_inbound`セクションを追加する（core変更。§2の`core-change-approved`対象）。
セクションが無い顧客ではWebhookは404を返し、この機能は存在しないのと同じになる。

```yaml
credentials:
  line: vault://aberikiya/line                       # 既存: チャネルアクセストークン
  line_channel_secret: vault://aberikiya/line_channel_secret  # 新規: 署名検証用
line_inbound:
  allowed_senders:            # 画像を受け付けるLINE userId（スタッフ）。空なら誰も受け付けない
    - Uxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
  targets: [instagram, google_business_profile]   # 投稿先。片方だけも可
  google_business_profile:    # targetsにGBPを含む場合は必須
    account_id: "1234567890"
    location_id: "9876543210"
  confirm: line               # line（既定。LINE上で確認してから投稿）| none（確認なしで投稿）
```

- `allowed_tools`には、使うツールをすべて入れる: `line.content.save` / `line.message.reply` /
  `line.message.send` / `instagram.post.create` / `google_business_profile.post.create` /
  `google_business_profile.photo.add`。
  Webhookからの実行もRouterを通るので、許可リスト・入力検証・監査ログはMCP/RESTと同じに効く。
- 資格情報は平文で書かない。チャネルシークレットの実体は`VAULT__<CUSTOMER>__LINE_CHANNEL_SECRET`。

### 2. Webhookの受け口と署名検証

- `POST /webhooks/line/<customer>`（`interfaces/webhooks/line-webhook.ts`）。
  LINE Developersの「Webhook URL」に`https://vaixio.digitarod.com/webhooks/line/<customer>`を設定する。
- 署名検証: リクエストボディの**生バイト列**に対し、チャネルシークレットをキーとしたHMAC-SHA256を計算し、
  Base64にした値が`X-Line-Signature`ヘッダと一致するか定数時間比較する。
  - 生バイトを得るため、このルートだけはMCP用Expressアプリ（全体に`express.json()`がかかっている）より前段の
    外側アプリで`express.raw()`を使って受ける。JSONを再シリアライズして検証することはしない。
- 応答:
  - 顧客が存在しない／`line_inbound`が無い → 404
  - 署名ヘッダが無い・不一致 → 401（ボディは処理しない）
  - チャネルシークレットが未設定 → 503（ログに`hint`付きで記録）
  - 検証OK → 即座に200を返し、イベント処理は非同期で行う（LINEの応答タイムアウトとリトライを避ける）。
    LINE Developersの「検証」ボタン（eventsが空）も200になる。
- 同じ顧客・同じ送信者のイベントは**プロセス内で直列に処理**する（複数枚の画像が別々のWebhookで同時に届いても
  下書きが壊れないように）。
- 同じ画像（同じ`message.id`）が再送で2回届いても1枚として扱う（下書き内の`line_message_id`で判定）。
  テキスト・postbackの再送はそのまま処理する（キャプションの上書き・条件付きの状態遷移なので二重投稿にはならない）。
- ボディがJSONとして不正なら400。顧客のDB射影が引けない（DB障害）時は503を返し、LINEの再送に任せる。

### 3. どの送信者・どのイベントを受け付けるか

- 対象は`source.type: "user"`（1対1トーク）かつ`source.userId`が`allowed_senders`に含まれるもののみ。
  グループ・トークルームのイベント、許可外ユーザーのイベントは**保存も返信もせず無視**する
  （そのLINE公式アカウントを一般のお客様が使っていても影響しない）。
  - 許可外ユーザーから画像が届いた場合だけ、調査用に`log()`へ`phase: line_webhook_sender_not_allowed`を記録する。
    お店のお客様かもしれないため、送信者の`userId`は**記録しない**。スタッフの登録はダッシュボードの登録コードで行う。
- 扱うイベント: `message`（`image` / `text`）と`postback`。それ以外（follow、スタンプ、動画など）は無視する。
  - 動画、および外部コンテンツ（`contentProvider.type: external`）の画像はv1では対象外（「写真を送ってください」と返信する）。

### 4. 画像の取得と一時公開URL（Instagram・GBPが取りに来るため）

- Instagram Graph APIもGBP APIも画像を**公開HTTPSのURL**で受け取り、自分で取りに来る。
  そこで画像はVAIXIO自身が一時的に配信する。
- 取得: 新ツール`line.content.save`（`connectors/line`、destructive: false）が
  `GET https://api-data.line.me/v2/bot/message/{messageId}/content`をチャネルアクセストークンで呼び、
  Content-Typeと先頭バイト（JPEG/PNG）を検証してから`core/media`の一時メディアストアに保存する。
  - 1枚あたり上限10MB。それ以外の形式・サイズは`INVALID_INPUT`。
  - 戻り値: `{media_id, url, content_type, bytes, width, height}`。
- 保存先: `data/media/<media_id>`（Docker volume `vaixio_data`）＋メタデータ（顧客、Content-Type、期限）。
  `media_id`は推測不能な32バイト乱数（base64url）。
- 配信: `GET /media/<media_id>`（`interfaces/media/mount.ts`）。認証なし・期限切れ/不明は404。
  `Cache-Control: private, no-store`、`X-Robots-Tag: noindex`。一覧・推測の手段は提供しない。
  公開URLの基点は既存の`VAIXIO_PUBLIC_BASE_URL`。

### 5. 複数枚・カルーセル

- LINEで複数枚まとめて送ると、画像ごとに別の`message`イベントが届き、各イベントの`imageSet`
  （`{id, index, total}`）で同じまとまりだと分かる。
- 下書きは画像を`imageSet.index`順（`imageSet`が無ければ受信順）に並べて保持する。最大10枚
  （Instagramカルーセルの上限）。11枚目以降は追加せず「最大10枚までです」と返信する。
- 返信は**まとまりが揃った時点で1回だけ**送る（`imageSet`ありなら`total`枚揃ったら、無ければ1枚ごと）。
  まとまりが揃わなくても（一部の画像が届かなくても）、テキストを送れば届いた分でキャプション入力に進める。
- 投稿先ごとの扱い:
  - Instagram: 1枚なら通常の画像投稿、2〜10枚ならカルーセル投稿（既存`instagram.post.create`の`media`配列）。
    Instagramはアスペクト比4:5〜1.91:1の範囲外の画像を受け付けず、カルーセルは1枚目の比率に揃えて表示される。
    確認メッセージで範囲外の画像があれば警告する（v1では自動トリミングはしない）。
  - GBP: GBPの投稿（ローカル投稿）は1投稿に写真1枚。**1枚目を投稿に使い、2枚目以降はビジネスプロフィールの
    「写真」（カテゴリ`ADDITIONAL`）に追加する**（`google_business_profile.photo.add`）。写真追加の一部が失敗しても
    投稿自体は成功扱いとし、結果通知で失敗枚数を知らせる。

### 6. キャプション

- 画像を受け取ったら「投稿文（キャプション）を送ってください」と返信し、次にそのスタッフから届いた
  テキスト（前後の空白は除く）を下書きのキャプションにする。クイックリプライの[キャプションなし]でも可。
- 確認・結果のメッセージには、残りの写真が投稿の中ではなくGoogleマップのお店の「写真」に載ることを書く。
- キャプションなしの場合、GBPには投稿（ローカル投稿は本文が必須）を作らず、全ての写真を「写真」に追加するだけにする。
  Instagramはキャプション空で投稿する。
- 確認待ちの間に再度テキストが届いたら、キャプションを差し替えて確認メッセージを出し直す。
- 画像が届く前のテキスト（開いている下書きが無い時）は無視する（通常の会話を誤って投稿文にしないため）。
- 長さ: Instagramは2200文字、GBPは1500文字まで。超える場合は理由を返信して`awaiting_caption`に戻し、
  短いテキストを送り直してもらう。
- 確認待ちの間に追加の画像が届いたら、下書きに加えて確認メッセージを出し直す。

### 7. 投稿前の確認

既定は **LINE上で確認してから投稿（`confirm: line`）**（2026-12-19ユーザー確認済み）。

- キャプションが決まったら、次を含む確認メッセージを返信する:
  投稿先（Instagram: 画像N枚・カルーセル／GBP: 1枚目を投稿・残りを写真に追加）、キャプション、警告（アスペクト比・文字数）。
  クイックリプライ: [投稿する]（postback `vaixio:post:<draftId>`）[やめる]（postback `vaixio:cancel:<draftId>`）。
- postbackは下書きの送信者本人のものだけ受け付ける（他人のpostbackは「処理済みか期限切れ」と返す）。
- [投稿する]が押されたら、まず「投稿しています…」とreplyで即答し、各投稿先を順に
  Router経由で`dry_run: false`として実行する（`forceDryRun: false`。予約投稿と同じく、確認ボタンを押したことを
  実行意思の確認とみなし、`dry_run_first`の強制は適用しない）。
- 同じ下書きに対して[投稿する]が2回押されても二重投稿しない（状態遷移`awaiting_confirm → posting`を
  条件付き更新で1回だけ通す）。
- `confirm: none`の場合は、キャプションを受け取った時点（または[キャプションなしで進む]）で確認なしに投稿する。

### 8. 下書きの状態とデータ（DB）

新テーブル`line_post_drafts`（core変更。マイグレーションは`npm run db:generate`で生成）。
DBが唯一の真実の源（予約投稿と同じ扱い）。`DATABASE_URL`未設定ならWebhookは503を返す。

| 列 | 内容 |
|---|---|
| id | uuid |
| customer_id | customers.id |
| sender_id | LINE userId |
| status | `collecting` → `awaiting_caption` → `awaiting_confirm` → `posting` → `posted` / `partially_failed` / `failed`、または `cancelled` / `expired` |
| caption | text, nullable |
| media | jsonb: `[{media_id, url, line_message_id, image_set_id, index, width, height}]` |
| results | jsonb: 投稿先ごとの `{target, ok, id?, error_code?, message?}` |
| created_at / updated_at / expires_at | 下書きの期限は作成から24時間 |

- 1人のスタッフにつき、開いている下書き（`collecting`〜`awaiting_confirm`）は1つ。新しい画像はそこに追加する。

### 9. 画像の保持期間と削除

- 一時メディアの期限:
  - 投稿完了（`posted` / `partially_failed` / `failed`）から24時間（Instagram・GBPが非同期で取りに来る余裕）。
  - `cancelled` / `expired`になった下書きの画像は即時削除。
  - どの場合も保存から最長7日で必ず削除する（上限）。
- `interfaces/scheduler/media-cleanup-job.ts`が1時間おきに期限切れの画像ファイルを削除し、
  24時間を過ぎた未完了の下書きを`expired`にする（スタッフに「期限切れのため破棄しました」とは通知しない）。
- 投稿後のInstagram・GBP上の画像は各サービス側のコピーであり、VAIXIOの削除とは無関係に残る。

### 10. 失敗時の通知

- スタッフへ: 投稿結果をLINEで知らせる。reply tokenは時間が経つと使えないため、投稿後の結果は
  `line.message.send`（push）で送る（LINEの無料メッセージ通数を1投稿あたり1通消費する）。
  - 例: 「Instagram: 投稿しました ／ Googleビジネスプロフィール: 失敗（連携の有効期限切れ。管理者に連絡してください）」
  - 成功した投稿先には、公開された投稿を開けるURLを次の行に付ける（Instagramは`permalink`、GBPの投稿は`search_url`）。
    URLを取れなかった時は付けない。その場合も投稿は成功として知らせる。GBPの「写真」への追加には付けない。
  - エラーはtaxonomyの`code`に応じた日本語の短文にする。`AUTH_EXPIRED`は「連携のやり直しが必要」。
- 運用者へ: すべての投稿はRouterを通るので監査ログ（ダッシュボードの「実行履歴」）とフライトレコーダに残り、
  `vaixio.errors.recent`で調べられる。Webhook処理自体の失敗は`log()`に`phase: line_webhook_failed`で記録する。
- 部分失敗（片方だけ成功）の時に自動リトライはしない（二重投稿を避ける）。

### 11. 追加するツール

| ツール | destructive | 内容 |
|---|---|---|
| `line.content.save` | false | 上記4。入力`{message_id}` |
| `line.message.reply` | true | reply tokenで返信。入力`{reply_token, message, quick_reply?}`。`dry_run`対応 |
| `google_business_profile.post.create` | true | GBPのローカル投稿を作成。入力`{account_id, location_id, summary, photo_url?}`。`dry_run`対応。My Business API v4 `POST accounts/{a}/locations/{l}/localPosts`（`topicType: STANDARD`, `languageCode: ja`, `media: [{mediaFormat: PHOTO, sourceUrl}]`） |

| `google_business_profile.photo.add` | true | ビジネスプロフィールに写真を追加。入力`{account_id, location_id, photo_url}`。`dry_run`対応。My Business API v4 `POST accounts/{a}/locations/{l}/media`（`mediaFormat: PHOTO`, `locationAssociation.category: ADDITIONAL`, `sourceUrl`） |

既存の`instagram.post.create`（カルーセル対応済み）と`line.message.send`はそのまま使う。

## 既知の制約・スコープ外

- **1つのLINEチャネルに設定できるWebhook URLは1つだけ**。既に別システム（チャットボット等）が
  Webhookを使っているチャネルではそのままでは併用できない。LINEにはVAIXIOを登録し、
  VAIXIOから転送する（`specs/line-webhook-forwarding.md`）。
- 動画、スタンプ、Instagramのリール/ストーリー、GBPのイベント/特典投稿は対象外。
- 画像の自動トリミング・リサイズはしない（Instagramの比率制限で失敗しうる。確認時に警告のみ）。
- ダッシュボードでの承認画面・下書き一覧は今回作らない（確認はLINE上で行う）。
- プロセス内の直列化とメディアの保存先はVPS 1台・1プロセス前提。水平スケール時は見直しが必要。
- My Business API v4（localPosts）はGoogle Cloudプロジェクト側でのアクセス承認が必要な場合がある。

## 関連ファイル

- `interfaces/webhooks/line-webhook.ts`（受け口・署名検証）/ `interfaces/webhooks/line-flow.ts`（下書きの状態遷移と返信）
- `interfaces/media/mount.ts`（一時メディア配信）/ `interfaces/scheduler/media-cleanup-job.ts`
- `core/media/media-store.ts`（一時メディアストア、core変更）
- `core/db/schema.ts`の`linePostDrafts`・`core/db/repositories/line-post-drafts.ts`（core変更）
- `core/domain/schemas.ts`の`CustomerConfig.line_inbound`（core変更）
- `connectors/line/`（`line.content.save` / `line.message.reply`）
- `connectors/google-business-profile/`（`google_business_profile.post.create`）

## 実装後の差分メモ

- 2026-12-19 実装。fixture/単体テスト（`interfaces/webhooks/*.test.ts`、`interfaces/media/mount.test.ts`、
  `connectors/line|google-business-profile/adapter.test.ts`、`core/media/media-store.test.ts`）と
  DB統合テスト（`core/db/repositories/line-post-drafts.test.ts`、`DATABASE_URL`設定時のみ）を追加。
- 「揃わないまま60秒で先へ進む」タイマーは実装せず、テキストを送れば届いた分で進める形にした（§5）。
- 実LINEチャネル・実Instagram・実GBPでの疎通は未確認（チャネルシークレット・連携済みアカウントが用意でき次第確認する）。
- ダッシュボードに新しい画面は追加していないため、Playwright E2Eは追加していない。
