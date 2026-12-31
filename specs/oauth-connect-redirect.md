# OAuth連携後にダッシュボードへ戻す

> 2026-12-02 実装と同じPRで作成（仕様駆動開発）。

## 目的

Instagram / Facebookページ / Googleビジネスプロフィール / TikTok の連携が終わると、これまでは
「…を連携しました。このタブは閉じて構いません。」というテキストだけの画面で止まっていた。
連携はダッシュボードの「連携する」ボタンから始めるので、終わったらダッシュボードの連携ページに戻り、
結果をそこで表示する。

## 仕様

- 4つのOAuthコールバック（`/oauth/<platform>/callback`）は、成功・失敗のどちらでも
  ダッシュボードの `/connections` へリダイレクトする。
  - 成功: `/connections?connected=<platform>&account=<表示名>`
  - 失敗: `/connections?connect_error=<platform>&message=<理由>`（理由は300文字まで）
  - `platform` はトークン保存時の値（`instagram` / `facebook_page` / `google_business_profile` / `tiktok`）。
- **戻り先のホストは連携を開始したホスト**（例: `vaixio.digitarod.com`）。コールバックURLは
  `VAIXIO_PUBLIC_BASE_URL` 側に固定（各サービスに登録するリダイレクトURIは1つで済む）だが、
  ダッシュボードのセッションCookieはホストごとなので、別ホストに戻すとログインし直しになるため。
  - 開始時の `Host` をOAuthの `state`（HMAC署名＋10分TTL）に埋め込む。署名で改ざんを防ぎ、
    さらに `VAIXIO_ALLOWED_HOSTS` が設定されていればそれに含まれるホストにしか戻さない（オープンリダイレクト対策）。
  - `state` が不正/期限切れで戻り先が分からない場合は `VAIXIO_PUBLIC_BASE_URL` の `/connections` に戻し、
    「もう一度やり直してください」と表示する。
- Googleビジネスプロフィールだけは、コールバックのドメインを`GOOGLE_BUSINESS_PROFILE_REDIRECT_BASE_URL`で変えられる
  （任意。未設定なら`VAIXIO_PUBLIC_BASE_URL`）。Googleは許可画面に戻り先のドメインを表示するため。
  許可の開始とトークンの取得で同じURLを使い、連携後に開始元のホストへ戻る動作は変わらない。
- ダッシュボードの連携ページは、クエリがあれば成功（info）/失敗（error）のメッセージを表示し、
  再読み込みで同じメッセージが出ないようにクエリを消す（`web/src/components/connections/ConnectResultBanner.tsx`）。
- 例外: TikTokの環境変数が未設定のときの「準備中」画面（503）は、これまでどおりその場で表示する。
- 実装: `interfaces/oauth/oauth-flow.ts`（state・戻り先・リダイレクトURLの共通部品）。

## 既知の制約

- 連携の開始・完了にはダッシュボードへのログインが必要（`specs/customer-access.md` §2）。未ログインで連携URLを開くと
  ログイン画面に転送される。
- ダッシュボードのGoogleログイン（`interfaces/dashboard-api/google-auth.ts`）は対象外（独自のstateを持つ）。
