# API設定（ダッシュボード）

## 目的

GASなどのプログラムや、ClaudeなどのAIからVAIXIOを呼び出すための情報を、お客様が画面だけで用意できるようにする。
これまでは、お店ごとに運営者がサーバーの環境変数へトークンを入れて再起動する必要があった。

## 仕様

### 1. トークン

- お店ごとに10件まで。「GAS用」のように名前（1〜50文字）を付け、用途ごとに発行・停止できる。
- 形式は`vaixio_`＋32バイトの乱数（base64url）。**全体を返すのは発行した時の1回だけ**で、DBには`api_tokens`に
  SHA-256ハッシュと末尾4文字だけを保存する。
- 使えるのは自分のお店だけ。MCP（`/mcp/<顧客ID>`）とREST（`/v1/customers/<顧客ID>/...`）の両方に使え、
  許可ツール・dry_run・監査ログの扱いは従来のトークンと同じ。利用停止中のお店では使えない（`specs/admin-console.md` §5）。
- 停止すると行を消し、その時から使えない。
- 最後に使った日時を残す。呼び出しのたびに書き込まないよう、更新は1分に1回まで。残せなくても呼び出しは通す。
- **運営者が環境変数（`VAULT__<顧客>__MCP_TOKEN`）に入れたトークンも、これまで通り使える。** 先にこちらを照合するため、
  DBに接続できない間も使える。画面には「担当者が設定したトークンがあります」とだけ出し、値も末尾も出さない。
- 画面で発行したトークンは、DBに接続できない間は`503`（`unauthorized`にすると、トークンの間違いと誤解されるため）。

発行にパスワードの再入力は求めない。ログイン中の人は画面からそのまま投稿でき、発行しても既存のトークンは見えないため。
発行と停止は、操作した人のアカウントIDをログに残す（`api_token_created` / `api_token_revoked`。トークンは残さない）。

### 2. API

すべて`requireAuth`で、対象は常にログイン中の顧客。

| エンドポイント | 内容 |
|---|---|
| `GET /dashboard-api/api-settings` | `{customerId, limit, managedToken: boolean, tokens: [{id, name, hint, createdAt, lastUsedAt}]}` |
| `POST /dashboard-api/api-settings/tokens` | `{name}` → 201 `{token, item}`。`Cache-Control: no-store` |
| `DELETE /dashboard-api/api-settings/tokens/:id` | 204。無い・他のお店のものは404 `NOT_FOUND` |

エラー: `INVALID_INPUT` 400、`API_TOKEN_LIMIT` 409、`NOT_ALLOWED` 403、`API_UNAVAILABLE` 503。

### 3. 画面（`/api-settings`）

1. **接続に使う情報**: 呼び出し先のURL（開いている画面と同じドメイン）と顧客IDをコピーできる。
2. **トークン**: 発行、一覧（名前・末尾4文字・発行日・最後に使った日時）、停止（確認あり）。
3. **使い方**: GASにそのまま貼れる見本（使えるツールの一覧を取るだけで、投稿はしない）と、MCPの接続先。

### 4. メニュー

「どこから頼み、どこへ届き、どうなったか」の順に並べる。

| 区分 | メニュー |
|---|---|
| インプット | 投稿（`/post`）、チャット設定（`/chat`）、API設定（`/api-settings`） |
| アウトプット | 連携サービス（`/connections`） |
| 記録 | 実行履歴（`/audit`） |

- **スマホ・タブレット**（幅1024px未満）では、画面の下に「投稿」「連携サービス」「実行履歴」「メニュー」の4つを常に出す。
  「メニュー」を押すと、上の表の区分ごとに全部の項目と、ログアウトが出る。項目が増えても下の4つは変えない。
- 「連携サービス」は「投稿先」に変える予定。TikTokの審査の案内がこの名前で書かれているため、審査の結果が出るまで変えない。
- **チャット設定**は、使えるチャットをカードで並べる入口の画面。今はLINEだけで、選ぶと`/line`（LINE設定）へ進む。
  メニューは契約に含まれる顧客にだけ出す。まだ使えないサービスは出さない。

## 既知の制約・スコープ外

- トークンごとに使えるツールを絞ること、期限を付けることはできない。
- どのトークンからの呼び出しかは、実行履歴には出ない。
- 発行したトークンをもう一度見ることはできない。無くした時は、停止して新しく発行する。

## 関連ファイル

- `core/db/repositories/api-tokens.ts` / `core/auth-vault/api-access.ts`
- `interfaces/dashboard-api/api-token-routes.ts` / `interfaces/mcp/mount.ts` / `interfaces/rest/mount.ts`
- `web/src/pages/ApiSettingsPage.tsx` / `web/src/pages/ChatPage.tsx` / `web/src/components/layout/DashboardLayout.tsx`
