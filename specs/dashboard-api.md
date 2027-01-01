# ダッシュボードAPI（interfaces/dashboard-api）

## 目的

顧客（サロン等の担当者）が、AIエージェント向けのMCP/RESTとは別に、人間としてログインして
「自分のOAuth連携状況」「自分の監査履歴（AIに何をさせたか）」を自分で見られるようにする。
founderが逐一問い合わせ対応しなくて済むセルフサービス化が目的。

## 仕様

### 認証モデル（MCP/RESTとは完全に別の信頼領域）

- httpOnly・Secure（本番）・SameSite=Laxの`dashboard_session` Cookie。値は
  `dashboard_sessions.id`（UUID）そのもの。
- パスワードは`core/security/password.ts`（Node標準`crypto.scrypt`、ソルト付き）。
- MCP/REST用のBearerトークン認証とは検証経路もデータも一切混ぜない。

### 登録スコープ（v1の意図的な制約）

顧客側の新規登録は**「既に`customers/<name>/config.yaml`がコミット済みの既存顧客」限定**で、
運用者が発行した招待リンクが必要（`specs/customer-access.md`）。
Web経由で全く新規の顧客が自己登録してMCPまで即座に使えるようになる機能（フル
セルフプロビジョニング）は**スコープ外**。理由: Router/Registryは今も`config.yaml`を
唯一の許可判定の真実の源としており、DB上に`customers`レコードが（射影として）
存在するだけではMCP/RESTの許可には繋がらない。

### エンドポイント

全て`/dashboard-api/*`配下。リクエスト/レスポンスはJSON（登録/ログイン成功時は
`Set-Cookie`も返す）。

| メソッド・パス | 認証 | 概要 |
|---|---|---|
| `POST /auth/register` | 不要 | `{invite_token, email, password}`。password 10文字未満は400。招待が不明・期限切れ・使用済みなら404 `INVITE_INVALID`。emailが既存なら409 `EMAIL_TAKEN`。成功時201＋Cookie発行 |
| `POST /auth/invite` | 不要 | `{invite_token}` → `{customerName}`。招待元の店名の表示用（消費しない）。無効なら404 `INVITE_INVALID` |
| `POST /auth/login` | 不要 | `{email, password}`。不一致は401 `INVALID_CREDENTIALS`（存在有無を区別しない文言） |
| `POST /auth/logout` | Cookie | セッション削除。204 |
| `GET /me` | Cookie | `{email, customerSlug, customerName, isAdmin, lineAvailable, connectable}`。`connectable`は契約（許可ツール）に含まれるOAuth連携サービスで、画面はこのサービスの連携ボタンだけを出す。未認証は401 |
| `GET /connections` | Cookie | 自分の顧客に紐づくOAuth連携一覧（`{platform, accountId, accountName, connectedAt, expiresAt, autoRefresh}[]`。`accountId`は連携先でのアカウントのID。`connectedAt`は本人が連携した時刻で、トークンの自動更新では変わらない。記録を始める前の連携では`null`になり、画面に日付を出さない。**アクセストークン・更新用トークンは絶対に返さない**） |
| `GET /audit` | Cookie | 直近50件の監査イベント（`audit_events`由来、新しい順） |
| `/line`以下 | Cookie | LINE設定。詳細は `specs/dashboard-line-settings.md` |
| `/photo-post`以下・`POST /photos` | Cookie | 写真投稿。詳細は `specs/dashboard-photo-post.md` |
| `GET /tools`・`POST /tools/:toolName` | Cookie | 投稿画面用のツール実行（Router経由）。詳細は `specs/dashboard-post.md` |

### エラーレスポンス形

`{error: <コード文字列>}`。フロントエンド（`web/`）側でコードを日本語文言に変換する
（`web/src/lib/errorMessages.ts`）。バックエンド側で日本語文言を組み立てない
（フロント側に表示文言を一元化するため。バリデーション系の400は例外的に
バックエンドが直接日本語文を返す場合がある）。

## 既知の制約・スコープ外

- メールアドレスの所有確認（確認メール送信）・パスワードリセットは未実装
  （メール送信基盤が無いため。`dashboard_users.email_verified_at`列だけ用意済み）。
- ログイン試行のレート制限は最低限（ISSUES.md参照）。
- 1顧客(customer_id)に複数のdashboard_userを持てる設計（担当者が複数人いる想定）
  だが、お店の中での権限の差分（閲覧のみ等）は無く全員同じ権限。運営者の権限は `specs/admin-console.md`。

## 関連ファイル

- `interfaces/dashboard-api/mount.ts`（ルーティング・Cookie配線）
- `interfaces/dashboard-api/auth-service.ts`（登録/ログイン/ログアウトのロジック）
- `core/db/repositories/{customers,dashboard-users,dashboard-sessions,audit}.ts`
