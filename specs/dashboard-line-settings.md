# ダッシュボードのLINE設定

関連: `specs/line-image-crosspost.md`（LINEの写真→Instagram/GBP投稿の本体）、`specs/customer-access.md`、`specs/dashboard-api.md`

## 目的

LINEの写真投稿を使い始めるために必要だった運用者の作業（サーバーの環境変数・`config.yaml`の編集・ログからの
userId調べ・再起動）を無くし、お客様がダッシュボードの「LINE設定」画面だけで完結できるようにする。

## 仕様

### 1. 運用者と お客様の分担

- 使えるツールの範囲（`allowed_tools`）は今まで通り運用者が`config.yaml`で決める。画面から広げることはできない。
  `line.content.save` / `line.message.reply` / `line.message.send` が許可されていない顧客には
  「まだ有効になっていません」とだけ表示する。
- 投稿先の選択肢も、許可済みのツールがあるもの（Instagram: `instagram.post.create`、
  GBP: `google_business_profile.post.create`と`photo.add`）だけを出す。
- それ以外（LINEのキー、投稿先、GBPの店舗、確認の有無、送信できるスタッフ）は画面で設定する。再起動は不要。

### 2. 設定の置き場所と優先順位

- 画面で保存した設定は**Postgresが真実の源**（`line_settings` / `line_senders`）。
- チャネルシークレットと、以前の方式で登録したアクセストークンは`VAULT_ENCRYPTION_KEY`でAES-256-GCM暗号化して保存する。顧客IDを
  認証付きデータに含め、別の顧客の行へ移しても復号できないようにする。キーの全体を返すのは§7の
  パスワード確認を通した時だけ（ログには出さない）。
- `line_settings`に行がある顧客は、常に画面の設定だけを使う（連携解除後も`config.yaml`には戻らない）。
  行が無い顧客は、従来の`config.yaml`の`line_inbound`＋環境変数（`vault://`）で動く。
- 従来方式の顧客が初めて画面でキーを保存した時は、投稿先・確認の有無・送信者を画面の設定へ引き継ぐ。
- DB障害時は従来設定に戻さず、Webhookは503を返す（画面で外した送信者が復活しないように）。

### 3. LINEのキーの登録

お客様が入力するのは「チャネルID」と「チャネルシークレット」の2つ。アクセストークンはVAIXIOが自動で発行する
（`specs/line-easy-connect.md`）。「つなぐ」を押すと順に行う:

1. 2つの値でトークンを発行し、ボット情報を取得する。発行を断られたら`LINE_KEYS_INVALID`。
2. 今つながっているLINE公式アカウントと**違うアカウント**なら、何も変えずに`LINE_ACCOUNT_DIFFERENT`を返す。画面は両方の名前と
   ベーシックIDを示し、切り替えてよいかを確認する（同じ名前のアカウントを取り違えないため）。`switch_account: true`で切り替える。
   今のアカウントのチャネルIDが分からない時（LINE側で長期トークンが無効になっている等）は、確認せずに進める。
3. そのチャネルに**別のWebhook URL**が設定済みなら、何も変えずに`LINE_WEBHOOK_IN_USE`を返す。画面は今のURLを示し、
   置き換えてよいか、元のサービスにも転送するかを確認する（既存のチャットボット等を黙って止めないため）。今のURLはエラーの`message`に入れる。
   VAIXIOの別ドメイン（`VAIXIO_ALLOWED_HOSTS`）の同じパスは設定済みとみなし、URLを変えない。
4. 保存してから、LINEの接続テストをVAIXIOのURLに対して実行する。届かなければ`LINE_WEBHOOK_UNREACHABLE`とし、
   保存前の状態に戻す。
5. LINE側のWebhook URLを`<公開ドメイン>/webhooks/line/<顧客ID>`に設定する。公開ドメインは`LINE_WEBHOOK_BASE_URL`
   （任意。未設定なら`VAIXIO_PUBLIC_BASE_URL`）。指定するドメインは`VAIXIO_ALLOWED_HOSTS`にも入れる。

「Webhookの利用」のオン/オフはLINEのAPIでは変えられないため、オフの場合は画面でオンにするよう案内し、
オンになったら画面を自動で切り替える。

### 4. 送信できるスタッフの登録

- 画面の「登録コードを発行」で8文字のコードを出す。有効期限15分・1回限り・顧客ごとに最新の1つだけ有効。DBにはハッシュだけを保存する。
- スタッフがお店のLINEに「登録 <コード>」と送ると送信者として登録され、LINEに「登録しました」と返信する。
- コードが違う・期限切れの場合は何も返信しない（一般のお客様の会話に反応しないため）。
- 画面には登録済みスタッフのLINE表示名と登録日を出し、外すことができる。LINEのuserIdは画面に出さない。
  外した人の進行中の下書きは操作できなくなり、24時間で期限切れになる。

### 5. API（すべてログイン必須。対象は常にログイン中の顧客）

| エンドポイント | 内容 |
|---|---|
| `GET /dashboard-api/line` | 現在の設定。`{available, availableTargets, connected, managedBy, tokenMode, botName, webhook: {url, status}, targets, googleLocation, confirm, senders: [{id, name, createdAt}]}` |
| `PUT /dashboard-api/line/connection` | `{channel_id, channel_secret, switch_account?, replace_webhook?, keep_existing?}`。§3。成功時は`GET`と同じ形 |
| `DELETE /dashboard-api/line/connection` | 連携解除。キーを消し、以後Webhookは404。スタッフの一覧と転送先も消す |
| `PUT /dashboard-api/line/settings` | `{targets, google_location: {account_id, location_id, name}?, confirm: boolean}` |
| `PUT /dashboard-api/line/reviews` | 新しい口コミの通知のオン・オフ。`specs/review-reply.md` §6 |
| `GET /dashboard-api/line/locations` | GBPの店舗一覧（`google_business_profile.location.list`をRouter経由で実行） |
| `POST /dashboard-api/line/sender-code` | `{code, expiresAt}` |
| `DELETE /dashboard-api/line/senders/:id` | スタッフを外す |
| `GET /dashboard-api/line/keys` | `{customerId, basicId, channelId, channelSecretHint, accessTokenHint, canReveal}`。§7 |
| `POST /dashboard-api/line/keys/reveal` | `{password}` → `{channelSecret, accessToken}`。§7 |
| `/dashboard-api/line/destinations` | 通知の転送先。`specs/line-webhook-forwarding.md` §6 |

- `managedBy`: `dashboard` / `config`（従来方式で稼働中。送信者の一覧は空で返す）/ `none`。
- `tokenMode`: `auto`（トークンを自動で発行）/ `manual`（以前に登録した長期トークン。`config.yaml`の方式を含む）/ `null`（未連携）。
- `webhook.status`: `active` / `inactive`（「Webhookの利用」がオフ）/ `other_url` / `unknown`（LINEに問い合わせできない）。
- エラーは`{error: <コード>, message?}`。`LINE_KEYS_INVALID`・`LINE_WEBHOOK_UNREACHABLE`・
  `INVALID_INPUT`は400、`LINE_WEBHOOK_IN_USE`・`LINE_ACCOUNT_DIFFERENT`・`LINE_NOT_CONNECTED`は409、`NOT_ALLOWED`は403、`LINE_UNAVAILABLE`は503。
  `LINE_PASSWORD_WRONG`は403、`LINE_PASSWORD_UNSET`は409、`LINE_REVEAL_LIMIT`は429。

### 6. 画面（`/line`、メニュー「チャット設定」→「LINE」）

メニューは契約に含まれる顧客にだけ出す（`GET /dashboard-api/me`の`lineAvailable`）。

1. **LINE公式アカウント**: 未連携の時は3つの手順を1段ずつ案内（`specs/line-easy-connect.md` §1）。連携後は、IDとキーの確認（§7）、接続中のアカウント名、
   Webhookの状態、キーの変更、連携解除（確認あり）。
2. **投稿先**: Instagram / GBPのチェック、GBPの店舗選択、「投稿前にLINEで確認する」（既定オン）。
3. **写真を送れるスタッフ**: 登録コードの発行、一覧、外す。
4. **ほかのサービスへの転送**: `specs/line-webhook-forwarding.md`。
5. **口コミの返信**: `specs/review-reply.md`（契約に含まれるお店だけ）。

### 7. IDとキーの確認

LINE Developersのものと同じか確かめたり、別のサービスに同じキーを設定したりできるよう、登録した内容を画面で確認できる。

- いつも表示: LINEのベーシックID、チャネルID、VAIXIOの顧客ID、Webhook URL（コピーできる）。
  ベーシックIDとチャネルIDはその場でLINEに問い合わせる。取得できなければ「確認できません」と出す。
- キーは末尾4文字だけを出す（16文字未満の値は何も出さない）。トークンを自動で発行しているお店では、キーは
  チャネルシークレットだけで、トークンは出さない（`accessTokenHint`と`accessToken`は`null`）。
- 全体の表示には**ログインのパスワードの再入力**が必要。トークンがあればお店になりすましてメッセージを送れるため、
  開いたままの画面から他人に見られないようにする。表示して1分たつと画面は伏せ字に戻る。
- パスワードの確認は1人につき15分に5回まで（通れば数え直す）。回数はサーバーのメモリに持ち、再起動で消える。
- 全体を見た時と、パスワードが違った時は、アカウントIDと日時をログに残す（`line_keys_revealed` / `line_keys_reveal_refused`）。
  記録できない時は表示しない。応答は`Cache-Control: no-store`。
- パスワードの無いアカウント（Googleログインだけ）は末尾4文字まで。Googleでの本人確認のやり直しは、ログイン済みの
  ブラウザでは選ぶだけで通ることがあるため、確実な方法を決めてから対応する。
- `config.yaml`で動いているお店（`managedBy: config`）のキーは運用者の管理なので出さない（`LINE_NOT_CONNECTED`）。
- 管理者の画面からは、これまで通りお店のキーを見られない（`specs/admin-console.md`）。
- 許可ボタンでつなぐサービス（Instagram・GBP・TikTok等）のトークンは自動で更新され、お客様が使う場面が無いため、表示しない。

## 既知の制約・スコープ外

- 監査ログ（`audit_events`）はツール呼び出しの記録なので、設定の変更は載らない。
- 1つの顧客につきLINE公式アカウントは1つ。別のプロバイダーのアカウントへ切り替えた場合、LINEのuserIdが
  変わるためスタッフの登録をやり直す必要がある。
- `LINE_API_BASE_URL`は自動テスト用にLINE APIの接続先を差し替える環境変数。本番では設定しない。

## 関連ファイル

- `core/auth-vault/secret-box.ts` / `core/db/repositories/line-settings.ts` / `core/registry/line-connection.ts` / `core/registry/line-token.ts`（core変更）
- `interfaces/line/line-api.ts` / `interfaces/dashboard-api/line-service.ts` / `interfaces/dashboard-api/line-routes.ts`
- `interfaces/webhooks/line-webhook.ts`（設定の読み込みと登録コードの受け付け）
- `web/src/pages/LinePage.tsx` / `web/src/components/line/`
