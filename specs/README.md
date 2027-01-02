# VAIXIO 仕様書（specs/）

このディレクトリは**仕様駆動開発**のための機能仕様書を置く場所。`architechure/`が
プロダクト全体の設計思想、`docs/`が自動生成のツールカタログであるのに対し、
`specs/`は**個々の機能・サブシステムが「何を」「なぜ」「どう」実現するかを人が書く**場所。

## 運用ルール

1. **新機能は実装前にspecを書く**（またはPRの説明にspecへの差分を含める）。小さな
   バグ修正やリファクタリングにはspecは不要。「新しいツール」「新しいAPI」「新しい
   画面/フロー」「新しいDBテーブル」を追加する時が対象。
2. specは**実装後も陳腐化させず更新する**。実装とspecが乖離したら、気づいた人が
   直す（コードレビューの一部として扱う）。
3. ファイル名は `specs/<subsystem>.md`。1ファイル1サブシステム（例:
   `specs/instagram-connector.md`, `specs/dashboard-api.md`）。
4. 各specの基本構成:
   - **目的**: なぜこれが必要か、誰のためか
   - **仕様**: 具体的な入出力・状態遷移・エラーケース（実装の詳細ではなく「外部から見た振る舞い」を書く）
   - **既知の制約・スコープ外**: 意図的にやっていないこと
   - **関連ファイル**: 実装の入り口となるファイルパス（specはコードの代わりにはならない。コードの真実は常にコード自身）

## 現在のspec一覧

- [instagram-connector.md](./instagram-connector.md) — Instagram投稿コネクタ + OAuth連携
- [line-connector.md](./line-connector.md) — LINEメッセージ送信コネクタ
- [google-business-profile-connector.md](./google-business-profile-connector.md) — Googleビジネスプロフィール連携（拠点一覧・口コミ取得/返信）
- [line-image-crosspost.md](./line-image-crosspost.md) — LINEで受け取った写真をInstagram・Googleビジネスプロフィールへ投稿（Webhook受信・LINE上での確認・カルーセル）
- [review-reply.md](./review-reply.md) — LINEで、Googleの口コミに返信する（新着の通知、AIの返信案）
- [line-reservation.md](./line-reservation.md) — LINEのトークで予約を受ける。Googleカレンダー・Notion連携
- [line-ai-caption.md](./line-ai-caption.md) — LINEで、AIと話しながら投稿文を作る（未実装）
- [line-ai-answer.md](./line-ai-answer.md) — LINEの質問に、お店の資料（Notion・スプレッドシート）をもとにAIが答える
- [facebook-page-connector.md](./facebook-page-connector.md) — Facebookページ投稿コネクタ
- [tiktok-connector.md](./tiktok-connector.md) — TikTok投稿コネクタ + OAuth連携（フェーズ1。監査用の承認画面はフェーズ2）
- [oauth-connect-redirect.md](./oauth-connect-redirect.md) — OAuth連携後にダッシュボードの連携ページへ戻して結果を表示する
- [dashboard-post.md](./dashboard-post.md) — ダッシュボードの投稿画面（TikTokへの投稿・予約投稿、Router経由のツール実行API）
- [legal-pages.md](./legal-pages.md) — 利用規約・プライバシーポリシーの公開ページ（/terms, /privacy、日英）
- [scheduled-posts.md](./scheduled-posts.md) — 予約投稿(vaixio.post.schedule): AIエージェントによる未来時刻でのツール実行
- [sheet-draft-scheduling.md](./sheet-draft-scheduling.md) — 表計算（GAS）からREST APIでTikTokの下書きを毎日予約する
- [database.md](./database.md) — Postgresスキーマとデータの真実の源の方針
- [customer-access.md](./customer-access.md) — 顧客IDと店名の分離・招待制の登録・SNS連携の本人確認
- [admin-console.md](./admin-console.md) — 管理者画面（お店の追加・機能の選択・招待・利用停止）
- [dashboard-api.md](./dashboard-api.md) — 顧客セルフサービスダッシュボードのバックエンドAPI
- [api-settings.md](./api-settings.md) — API設定画面（MCP/REST用トークンの発行・停止）とメニューの構成
- [dashboard-line-settings.md](./dashboard-line-settings.md) — ダッシュボードのLINE設定画面（キー・投稿先・送信スタッフ）
- [line-easy-connect.md](./line-easy-connect.md) — LINEの連携を、チャネルIDとシークレットの貼り付けだけにする
- [line-webhook-forwarding.md](./line-webhook-forwarding.md) — LINEの通知を複数のサービスへ転送する
- [dashboard-google-login.md](./dashboard-google-login.md) — ダッシュボードのGoogleログイン
- [web-dashboard.md](./web-dashboard.md) — ダッシュボードSPA(web/)
