# 顧客ID・招待制の登録・SNS連携の本人確認

> 実装前に書いた仕様（仕様駆動開発、CLAUDE.md §13）。2026-12-20 ユーザー承認済みの方針に基づく。

## 目的

これまでは顧客スラッグ（店名ベースで推測できる）を知っているだけで、第三者が次の2つをできた。

- その顧客としてダッシュボードに登録し、連携状況・実行履歴の閲覧や投稿をする
- `/oauth/<platform>/start?customer=<slug>` を開き、自分のSNSアカウントをその顧客の連携として上書きする

スラッグは秘密ではない前提に立ち、登録は招待制、SNS連携はログイン済みの本人だけにする。
あわせて、取引先名がURLに出ないよう、顧客IDをランダムにして店名を分離する。

## 仕様

### 1. 招待制の登録

- 運用者が管理者画面（`specs/admin-console.md`）か `npm run invite:create -- <顧客ID>` で招待リンクを発行する。
  - 形式: `<VAIXIO_PUBLIC_BASE_URL>/register#invite=<トークン>`。`#` 以降はサーバーに送られないため、アクセスログに残らない。
  - トークンは32バイトの乱数。DBには SHA-256 ハッシュだけを保存し、リンクは発行時に一度しか表示しない。
  - 有効期限は7日、使えるのは1回だけ。担当者が複数いる場合は人数分発行する。
  - 顧客がDBに無い（設定ファイル未配置・サーバー未起動）ならエラーで終了する。
- `POST /dashboard-api/auth/invite` `{invite_token}` → `{customerName}`。登録画面に招待元の店名を出すために使う（消費しない）。
- `POST /dashboard-api/auth/register` `{invite_token, email, password}`。`customer_slug` は受け付けない。
  - 招待の消費とアカウント作成は1つのトランザクション。作成に失敗したら招待は未使用のまま残る。同時に使われても成功は1回だけ。
  - 不明・期限切れ・使用済みはどれも 404 `INVITE_INVALID`（区別しない）。
  - メールの重複 409 `EMAIL_TAKEN` は、招待が有効な時だけ返す（招待なしで登録済みメールを調べられないように）。
- Googleでの登録: `GET /dashboard-api/auth/google/start?invite=<トークン>`。Googleに渡す `state` にはトークンのハッシュだけを入れる。
  既存アカウント（google_id またはメール一致）ならログインになり、招待は消費しない。
- 登録画面（`/register`）: 招待リンクから開くと店名を表示し、メールとパスワードだけを入力する。
  招待が無い・無効な場合はフォームを出さず、担当者から招待リンクを受け取るよう案内する。
- 既存のアカウントはそのまま使える（ログインに招待は不要）。

### 2. SNS連携の本人確認

全プラットフォーム共通で `/oauth/:platform/start` と `/oauth/:platform/callback` の手前に確認を置く
（`interfaces/oauth/connect-guard.ts`）。プラットフォームを追加しても自動で対象になる。

- **開始**: ダッシュボードにログインしていなければ `/login?reason=connect` へ送る（「連携にはログインが必要です」と表示）。
  `customer` がログイン中の顧客と違えば連携ページにエラーを出す。`customer` を省略した場合はログイン中の顧客を使う。
- **完了**: `state` の顧客と、ログイン中の顧客が一致する時だけトークンを保存する。他人が始めた連携のURLを踏まされて、
  自分のSNSが他人の顧客につながるのを防ぐ。
  - Cookieはホストごとなので、開始したホストと違うホストに戻ってきた場合は、開始したホストの同じコールバックへ一度転送してから確認する
    （転送先は署名済みの `state` に入っており、`VAIXIO_ALLOWED_HOSTS` でも検証する）。
- DBに接続できず確認できない時は503を返し、連携は進めない。
- 運用者が顧客の代わりに連携URLを開くことはできなくなる。必要なら自分用の招待でその顧客に登録する。

### 3. 顧客IDと店名の分離

- `npm run new-customer -- "<店名>"` で `customers/<顧客ID>/config.yaml` を作る。
  - 顧客IDは `c-` ＋ 8文字（小文字と数字。紛らわしい `0 1 i l o u` は使わない）。
  - ツールは何も許可しない状態で作る（`allowed_tools: []`）。必要なものを運用者が足す。
- `config.yaml` に任意の `display_name`（店名）を追加し、`customers.display_name` に射影する。店名はいつでも変更できる。
- `GET /dashboard-api/me` に `customerName` を追加する（未設定なら顧客ID）。画面上部に表示する。
- `docs/customers.md` は顧客IDに店名を併記する。
- 既存の顧客のIDは変えない（変えるとSNS連携・環境変数・登録がやり直しになる）。

### データ

新テーブル `dashboard_invites`（core変更、真実の源はPostgres）:
`id`, `customer_id(fk)`, `token_hash(unique)`, `created_at`, `expires_at`, `used_at(nullable)`。

## 既知の制約・スコープ外

- 招待をメールで送る機能は無い（メール送信基盤が無いため、運用者がリンクを渡す）。リンクを受け取った人なら誰でも使える。
- 顧客自身がスタッフを招待する画面は無い。運営者による招待の発行・一覧・取り消しは管理者画面で行う（`specs/admin-console.md`）。
- 既に登録済みの不審なアカウントは自動では分からない。導入時に `dashboard_users` を一度確認すること。

## 関連ファイル

- `interfaces/dashboard-api/auth-service.ts` / `mount.ts` / `google-auth.ts`
- `interfaces/oauth/connect-guard.ts`
- `core/db/repositories/dashboard-invites.ts`、`core/db/schema.ts`、`core/domain/schemas.ts`、`core/registry/customer-config.ts`（core変更）
- `scripts/create-invite.ts`、`tools/scaffold/new-customer.ts`
- `web/src/pages/RegisterPage.tsx`、`web/src/components/forms/RegisterForm.tsx`、`web/src/components/layout/TopBar.tsx`

## 実装後の差分メモ

- 2026-12-20 実装。実Postgresに対する単体・結合テストと、実ブラウザのE2E（招待の1回限り・無効表示、連携の本人確認）で検証済み。
- 実際のSNS・Googleを使った連携/登録は未確認。
- 運用コマンドを本番コンテナ内で実行できるよう、Dockerイメージに `scripts/` を含めた。
