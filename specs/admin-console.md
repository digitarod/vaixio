# 管理者画面（お店の追加・招待・利用停止）

> 実装前に書いた仕様（仕様駆動開発、CLAUDE.md §13）。2026-12-24 ユーザー依頼に基づく。

## 目的

お店の追加には、設定ファイルの作成・デプロイ・サーバーでのコマンド実行が必要だった。
運営者がダッシュボードだけで「お店を追加 → 機能を選ぶ → 招待リンクを渡す」まで行えるようにする。
取引先の店名を公開リポジトリに載せずに済むようにもする。

## 仕様

### 1. 管理者

- 管理者は `dashboard_users.is_admin` が true のアカウント。付け外しはサーバー上のコマンドだけで行い、画面・APIからは変更できない。
  - `npm run admin:grant -- <メールアドレス>` / `npm run admin:revoke -- <メールアドレス>`
- 管理者も1つのお店に所属する普通のアカウントで、自分のお店の画面はこれまで通り使える。
- 管理者APIは、未ログインなら401、管理者でなければ404（存在を知らせない）。
- 管理者ができるのは、お店の一覧・追加・変更・停止・再開、招待の発行・取り消しだけ。
  **お店になり代わった投稿・連携や、トークン・LINEのキー・投稿内容の閲覧はできない。**

### 2. お店の管理方法は2種類

| | 設定ファイルのお店（従来） | 画面で追加したお店 |
|---|---|---|
| 真実の源 | `customers/<ID>/config.yaml` | `customer_settings` テーブル |
| 画面でできること | 状況の確認、招待 | 状況の確認、招待、店名・機能の変更、停止・再開 |

- 同じIDのファイルがあれば常にファイルを使う。既存のお店の動作は変わらない。
- 画面で追加したお店の設定は、呼び出しのたびにDBから読む（変更・停止はすぐ効く）。
- DBに接続できない間、画面で追加したお店は「存在しない」扱いで拒否する。設定ファイルのお店のMCP/RESTには影響しない。
- 顧客IDは `c-` ＋ 8文字のランダム値（`specs/customer-access.md` §3 と同じ）。
- `confirm_policy: dry_run_first`、`audit: true` に固定する。

### 3. 機能

ツール名ではなく機能の単位で選ぶ。対応は `core/registry/features.ts`。

| 機能 | 使えるようになるもの |
|---|---|
| `instagram` | Instagramへの投稿 |
| `google_business_profile` | Googleビジネスプロフィールの投稿・写真・口コミ |
| `facebook_page` | Facebookページへの投稿 |
| `tiktok` | TikTokへの投稿 |
| `line` | LINEで送った写真の投稿（`instagram`・`google_business_profile`・`reservation`・`ai_answer` のどれかも必要） |
| `schedule` | 予約投稿 |
| `review_reply` | 口コミをLINEで受け取り、AIの案で返信（`line` と `google_business_profile` も必要） |
| `reservation` | お店のお客様がLINEで予約し、Googleカレンダーに登録（`line` も必要） |
| `notion` | LINE予約の記録とメニュー、自動応答の資料の読み込み（`reservation` か `ai_answer` も必要） |
| `ai_answer` | LINEに届いた質問にAIが答える（`line` も必要）。今月の回数をお店の一覧に出す |

1つ以上選ぶ。自己診断ツール（`vaixio.health` など）は選べない。

### 4. 招待

- 招待リンクの仕組みは `specs/customer-access.md` §1 と同じ（7日・1回限り・ハッシュだけ保存）。
- リンクは発行直後に一度だけ表示する。一覧には未使用で期限内の招待の期限だけを出し、取り消せる。
- リンクのドメインは、管理者が開いている画面と同じにする。

### 5. 利用停止と再開

- 停止すると、ログイン（既存のセッションを含む）、MCP/REST、LINEからの投稿、予約投稿、SNS連携がすべて止まる。未使用の招待は削除する。
- 停止中に予定時刻が来た予約投稿は失敗になり、再開しても実行しない（古い投稿が後から出るのを防ぐ）。
- データ（連携・LINE設定・実行履歴）は消さない。再開すると元に戻る。
- 停止中のお店の人が正しいパスワードかGoogleでログインすると「利用が停止されています」と表示する。
- 自分が所属するお店は停止できない。

### 6. API（`interfaces/dashboard-api/admin-routes.ts`）

| メソッド | パス | 内容 |
|---|---|---|
| GET | `/dashboard-api/admin/customers` | お店の一覧と状況 |
| POST | `/dashboard-api/admin/customers` | `{name, features}` で追加 |
| PATCH | `/dashboard-api/admin/customers/:id` | `{name, features}` を変更 |
| POST | `/dashboard-api/admin/customers/:id/suspend` ・ `/resume` | 停止・再開 |
| POST | `/dashboard-api/admin/customers/:id/invites` | 招待を発行。`{token, expiresAt}` |
| DELETE | `/dashboard-api/admin/invites/:id` | 未使用の招待を取り消す |

- 一覧の項目: 店名、顧客ID、管理方法、機能、停止中か、登録済みのメールと最終ログイン、有効な招待、連携中のサービス名、LINEの連携有無。
- エラー: 入力不正 400 `INVALID_INPUT`、無い 404 `NOT_FOUND`、設定ファイルのお店の変更 409 `MANAGED_BY_CONFIG`、
  停止中のお店への招待 409 `CUSTOMER_SUSPENDED`、自分のお店の停止 409 `OWN_CUSTOMER`、DB障害 503 `ADMIN_UNAVAILABLE`。
- 変更操作は `log()` に `phase: admin_*` と操作した人のアカウントIDを残す。招待トークンは記録しない。

### 7. Googleログインの確認

メールアドレスでのアカウント統合と新規登録は、Googleが `email_verified: true` を返した時だけ行う
（未確認のメールで他人・管理者のアカウントに入られないように）。既に紐付いたGoogleアカウントのログインには影響しない。

### データ（core変更）

- `dashboard_users.is_admin`（boolean、既定 false）
- `customer_settings`: `customer_id(pk, fk)`, `features(jsonb)`, `suspended_at(nullable)`, `created_at`, `updated_at`

## 既知の制約・スコープ外

- お店の削除、管理者によるパスワードの再設定、招待のメール送信、料金プランの管理は無い。
- MCP/REST用のトークンは、お店の人が「API設定」で発行する（`specs/api-settings.md`）。管理者の画面からは発行も閲覧もできない。
- 設定ファイルのお店は画面から停止できない。
- 「連携サービス」の画面には、選んでいない機能の連携ボタンも表示される（連携しても投稿はできない）。

## 関連ファイル

- `core/registry/customer-config.ts` / `features.ts` / `customer-id.ts`、`core/db/repositories/managed-customers.ts`
- `interfaces/dashboard-api/admin-routes.ts` / `session.ts` / `auth-service.ts` / `google-auth.ts`
- `scripts/set-admin.ts`
- `web/src/pages/AdminPage.tsx`、`web/src/components/admin/*`、`web/src/api/admin.ts`
