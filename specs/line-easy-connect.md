# LINEの連携を、2つの値の貼り付けだけにする

2027-01-02のユーザー依頼（導入の一番の課題は環境構築）に基づく。画面・API全体は`specs/dashboard-line-settings.md`。

関連: `specs/dashboard-line-settings.md`、`specs/line-webhook-forwarding.md`、`specs/admin-console.md`

## 目的

お店がLINEをつなぐ時に一番止まるのは、LINE Developersという開発者向けの画面で、長いアクセストークンを発行する所。
**トークンの発行をVAIXIOが行い、お店は「チャネルID」と「チャネルシークレット」を貼るだけ**にする。

| 作業 | 今 | 変更後 |
|---|---|---|
| Messaging APIの利用を始める | お店 | お店（LINEの決まりで、管理者本人の操作が必要） |
| チャネルシークレットを貼る | お店 | お店 |
| アクセストークンを発行して貼る | お店 | **無くなる**（代わりに、短い数字のチャネルIDを貼る） |
| Webhook URLの設定 | VAIXIO | VAIXIO |
| 「Webhookの利用」をオンにする | お店 | お店（LINEのAPIでは変えられない）。VAIXIOが自動で確かめる |

## 公式資料で確かめたこと（2027-01-02）

- チャネルIDとシークレットだけで「ステートレスチャネルアクセストークン」を発行できる（`POST https://api.line.me/oauth2/v3/token`）。
  有効なのは15分、発行数の制限は無い、取り消しはできない。
- 長期のトークンは1チャネルに1つで、**発行し直すと前のものが無効になる**。別のサービスも使っているお店では、今の手順が
  そのサービスを止めるおそれがある。新しい方式は、ほかのトークンに影響しない。
- Messaging APIを始める時に選ぶ「プロバイダー」は後から変えられない。ツールの運営会社のプロバイダーに、お店のチャネルを作る
  ことには、LINEが注意を促している。

## 実際の画面で確かめたこと（2027-01-02）

お店がLINE側で行うことは、すべてLINE Official Account Managerで済む。**LINE Developersは開かなくてよい。**

- 「設定」→「Messaging API」: 始める前は「Messaging APIを利用する」のボタン、始めた後は「Channel ID」と「Channel secret」が
  「コピー」のボタン付きで出る。
- 「設定」→「応答設定」: 「Webhook」のスイッチがある。

## 仕様

### 1. 連携の画面（`/line`）

未連携のお店には、次の順に1段ずつ出す。終わった段にはチェックを付ける。

1. **LINEの管理画面で、Messaging APIを始める**: 管理画面へのリンクと、押す順番。プロバイダーは**お店の名前で新しく作る**よう案内する。
2. **2つの値を貼る**: チャネルIDとチャネルシークレット（LINEの画面での表示は「Channel ID」「Channel secret」）。「つなぐ」で§2の確認を行う。
3. **Webhookをオンにする**: VAIXIOが状態を見て、オンになったら自動で完了にする。画面を開いている間は5秒おき、
   5分まで確かめる。その後は「もう一度確かめる」を出す。

- 前後の空白と改行は取り除く。チャネルIDに数字以外がある時や、2つを逆に貼った時は、送る前に知らせる。
- すでに連携しているお店が「キーを変更」を押した時は、2から始める。

### 2. 「つなぐ」を押した時

1. IDとシークレットでトークンを発行する。断られたら`LINE_KEYS_INVALID`（どちらかが違う）。何も保存しない。
2. 今と違うアカウントなら、切り替えてよいかを先に確認する（`specs/dashboard-line-settings.md` §3）。
3. 以後は以前と同じ: アカウント名の取得 → ほかのWebhookの確認 → 保存 → 接続テスト → Webhook URLの設定。失敗したら元に戻す。

### 3. トークンの扱い

- 保存するのはチャネルIDと、暗号化したシークレットだけ。発行したトークンはDBにもログにも残さず、サーバーのメモリに置く。
- 期限の2分前までは使い回す。同時に必要になっても、発行は1回にまとめる。シークレットを変えたら使い回さない。
- 発行を断られた時は`AUTH_EXPIRED`とし、「LINE側でシークレットが変わっていないか」をメッセージに書く。
  通信できない時は`UPSTREAM_DOWN`。一時的な失敗では、連携を解除しない。
- LINEからの通知の受け取り（署名の確認）は、トークンが無くても続けられる。

### 4. 今つながっているお店

- **何もしなくてよい。** 保存済みの長期トークンをそのまま使う。
- 「キーを変更」でIDとシークレットを登録すると新しい方式に変わり、VAIXIOに保存した長期トークンを消す。
  LINE側の長期トークンは、ほかのサービスが使っているかもしれないので取り消さない。画面でそう伝える。
- `config.yaml`と環境変数で動くお店は変わらない。
- 「IDとキーの確認」では、新しい方式のお店に「アクセストークンは自動で発行しています」と出す。全体の表示はシークレットだけになる。

### 5. APIとデータ

- `PUT /dashboard-api/line/connection`: `{channel_id, channel_secret, switch_account?, replace_webhook?, keep_existing?}`。
  `access_token`での登録は受け付けなくする（この画面だけが使うAPIのため）。
- `GET /dashboard-api/line`に`tokenMode: "auto" | "manual" | null`、`GET …/line/keys`の`accessTokenHint`は自動の時`null`。
- DB（core変更。別コミット＋`core-change-approved`）: `line_settings.channel_id`を追加。連携済みかどうかは、
  アクセストークンではなくシークレットの有無で決める（口コミの確認と、管理者画面の一覧も合わせる）。
- トークンの用意は`core/registry/line-connection.ts`の`resolveLineAccessToken`だけで行い、LINEコネクタは変えない。

## Digitarodが手伝う時

- **お店になり代わって設定する機能は作らない**（`specs/admin-console.md`）。キーをメールやチャットで受け取ることもしない。
- 電話か画面共有で、お店の方に手順1〜3を進めてもらう。貼るのは2つだけなので、その場で終えられる。
- 運営者が見られるのは、今と同じ「LINEが連携済みか」まで。どの段で止まっているかを運営者に見せるのは、次の「はじめての設定」で扱う。

## 決めたこと（2027-01-02）

1. **新しく登録する時は、新しい方式だけにする**。長期トークンの入力欄は無くす。入口が2つあると迷うため。
2. **運営者の代理入力は作らない**。必要になったら、お店が画面で許可した時だけ、書き込みだけできる形を別に考える。

## スコープ外

- 「はじめての設定」の画面（Instagram・Googleも含めた進み具合）と、GASの申し込みフォーム・案内メール。別の仕様書にする。
- LINE公式アカウントの開設と、Messaging APIの利用開始の自動化（LINEが方法を用意していない）。

## 完成の確認

- CLAUDE.md §9に加え、次を自動テストで確かめている: 2つの値だけでつながる、値が違えば何も保存しない、期限が来たら発行し直す、
  同時の呼び出しで発行が1回、今のお店が動き続ける、トークンとシークレットがログとDBに平文で残らない、
  新しい方式でも口コミの通知と管理者画面の「連携済み」が正しい。
- 本番のdigitarodで新しい方式に切り替え、写真の投稿と予約の返事が届くことを確かめる。
- 次のお客様で、連携にかかった時間を記録する（目標は、Messaging APIを始めてから5分以内）。

## 関連ファイル

- `core/db/schema.ts` / `core/registry/line-token.ts` / `core/registry/line-connection.ts` / `core/db/repositories/line-settings.ts` / `google-reviews.ts` / `managed-customers.ts`
- `interfaces/line/line-api.ts` / `interfaces/dashboard-api/line-service.ts` / `line-keys.ts`
- `web/src/components/line/LineSetupSteps.tsx` / `LineKeyForm.tsx` / `LineKeyGuide.tsx` / `LineWebhookWait.tsx` / `LineKeysPanel.tsx`、`web/src/lib/lineKeys.ts`
