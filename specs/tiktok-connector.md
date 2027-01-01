# TikTokコネクタ + OAuth連携

> 実装前に書いた仕様（仕様駆動開発）。実装中に判明した差分は、実装後に本ファイルの末尾「実装後の差分メモ」へ反映すること。
> TikTok側の仕様は変わりやすい。実装着手時に「参考資料」のURLで最新の記載を必ず確認し、本specと食い違えばTikTok公式を正とする。

## 目的

VAIXIO「発信」パッケージにTikTokを追加する。顧客（サロン等）から「TikTokにも投稿したい」という
要望があり、Blotatoのように **VAIXIOが1つのTikTokアプリ（API client）を持ち、顧客は自分の
TikTokアカウントをOAuthで連携するだけでAIエージェント（MCP）やREST経由で投稿できる** 状態を目指す。

TikTok Content Posting APIには次の大きな制約がある。設計はこれを前提にする。

- **監査（Audit）前のAPI clientから投稿したものは、すべて非公開（`SELF_ONLY`）になる**。
  また監査前は、24時間で投稿できるユーザーは最大5人までで、投稿時にアカウント自体が非公開設定である必要がある。
- 監査を通るには、TikTokのContent Sharing Guidelinesで決められた **投稿UX（投稿者名の表示、公開範囲を
  初期値なしで手動選択、インタラクション設定、商用コンテンツの表示、同意文、プレビュー）** と
  「ユーザーが明示的に同意してから送信する」流れが必要。
- 監査ではアプリが「幅広い利用者向けであること」も求められ、社内用・自分たちが管理するアカウント専用の
  アップロードツールは認められない。VAIXIOは不特定多数の事業者向けSaaSなので、この条件には合いやすい。

このため本specでは **段階的に作る**:

- **フェーズ1（本spec）**: コネクタ本体（OAuth・投稿者情報・投稿・状態確認）。監査前でも
  `inbox`モード（下書き送信）は実用になり、`direct`モードは非公開投稿として疎通確認できる。
- **フェーズ2（別spec `specs/tiktok-post-approval.md`、未作成）**: ダッシュボードの「TikTok投稿の承認画面」
  （監査要件のUX）と監査申請。AIエージェントが作った投稿案を人が承認画面で確定する流れにする。

## 仕様

### 認証（OAuth: TikTok Login Kit for Web）

- 顧客はダッシュボードにログインした状態で（`specs/customer-access.md` §2） `GET /oauth/tiktok/start?customer=<slug>` を開き、TikTokでログイン・許可するだけで連携が完了する
  （Instagram・Googleビジネスプロフィールと同じ体験。`interfaces/oauth/tiktok-connect.ts`）。
  `customer`は`customers/<slug>/config.yaml`が存在する既存顧客のみ有効。
- フロー:
  1. CSRF対策済み`state`（既存のHMAC署名＋10分TTLの仕組みを流用）を発行し、
     `https://www.tiktok.com/v2/auth/authorize/` へリダイレクトする。
     パラメータ: `client_key`, `response_type=code`, `scope`, `redirect_uri`, `state`
     （PKCEの要否はWeb向けLogin Kitの最新ドキュメントで確認し、必要なら付ける）。
  2. 要求スコープ: `user.info.basic`, `video.publish`, `video.upload`。
  3. `GET /oauth/tiktok/callback` で`state`を検証し、
     `POST https://open.tiktokapis.com/v2/oauth/token/`（`grant_type=authorization_code`）で
     `access_token` / `refresh_token` / `open_id` / `expires_in` / `scope` を取得する。
  4. `GET https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name,avatar_url` で表示名を取得する。
  5. `core/auth-vault/token-store.ts`に保存する:
     `{platform: "tiktok", customer, accessToken, refreshToken, accountId: open_id, accountName: display_name, obtainedAt, connectedAt, expiresAt}`。
  6. 連携時に許可されたスコープが不足していれば（ユーザーが一部を外した場合）、保存せずにエラー画面を出し、再連携を促す。
- **トークンの寿命はハードコードしない**。TikTokのドキュメントでもアクセストークンの寿命が「24時間」と「2時間」で
  記載が分かれている（リフレッシュトークンも365日／180日）。必ず応答の`expires_in`から`expiresAt`を計算する。
- **呼び出しの都度、有効期限を確認して更新する**（Googleビジネスプロフィールの`connectors/google-business-profile/token.ts`と同じ方式。
  定期リフレッシュジョブは持たない）。残り10分未満なら
  `POST https://open.tiktokapis.com/v2/oauth/token/`（`grant_type=refresh_token`）で更新する。
- **リフレッシュトークンは更新のたびに入れ替わり、古いものは即座に無効になる**。そのため:
  - 更新に成功したら、応答の新しい`refresh_token`で必ず上書き保存する。
  - **同じ顧客の更新処理が同時に走らないよう、顧客単位の直列化（in-processのPromiseチェーン/ミューテックス）を
    `connectors/tiktok/token.ts`の中に持つ**。並行実行されると、片方が古いリフレッシュトークンを使って失敗し、
    連携が切れる。VAIXIOはVPS単一インスタンス前提なのでin-processで足りる（複数インスタンス化する時は要再設計。
    BACKLOGの既知の設計メモ「token-storeは単一インスタンス前提」と同じ扱い）。
  - 更新に失敗したら`AUTH_EXPIRED`を返し、hintに再連携URL（`/oauth/tiktok/start?customer=<slug>`）を入れる。
- 必須環境変数: `TIKTOK_CLIENT_KEY` / `TIKTOK_CLIENT_SECRET` / `VAIXIO_PUBLIC_BASE_URL` / `OAUTH_STATE_SECRET`
  （後2つは既存OAuthと共用）。任意: `TIKTOK_CLIENT_AUDITED`（`"true"`のときだけ公開投稿を許可。後述）、
  `TIKTOK_MEDIA_URL_PREFIXES`（カンマ区切り。後述）。
- **core変更は不要**。`OAuthTokenRecord.refreshToken`はGoogleビジネスプロフィール対応時に追加済み。
  リフレッシュトークン自体の有効期限は`OAuthTokenRecord`に持たせない（必要になったらcore変更として別PRで検討）。

### ツール1: `tiktok.creator.info`

- **destructive: false**。入力なし。
- `POST https://open.tiktokapis.com/v2/post/publish/creator_info/query/` を呼び、次を返す:
  `{creatorUsername, creatorNickname, creatorAvatarUrl, privacyLevelOptions[], commentDisabled, duetDisabled, stitchDisabled, maxVideoPostDurationSec}`。
- 用途: AIエージェント（とフェーズ2の承認画面）が投稿前に「どのアカウントに出すか」「選べる公開範囲」
  「動画の最大秒数」を知るため。監査要件でも投稿のたびに最新の投稿者情報を取ることが求められている。
- 投稿者が現在投稿できない状態（TikTok側でエラー）なら、そのままtaxonomyに正規化して返す。

### ツール2: `tiktok.post.create`

- **destructive: true**（`confirm_policy: dry_run_first`の顧客ではrouterが`dry_run`を強制）。
- 入力（JSON Schemaは`connectors/tiktok/schemas/post-create.json`）:

  | フィールド | 型 | 必須 | 説明 |
  |---|---|---|---|
  | `mode` | `"inbox"` \| `"direct"` | ✓ | `inbox`=下書き送信（ユーザーがTikTokアプリの受信箱から仕上げて投稿）。`direct`=直接投稿 |
  | `media_type` | `"video"` \| `"photo"` | ✓ | |
  | `video_url` | string(url) | videoなら✓ | 動画の公開URL |
  | `photo_urls` | string(url)[] 1〜35件 | photoなら✓ | 画像の公開URL。件数上限はTikTok最新ドキュメントで確認 |
  | `photo_cover_index` | int | | 画像投稿のカバー画像（0始まり） |
  | `title` | string | | 動画: キャプション（最大2200文字）。画像: タイトル |
  | `description` | string | | 画像投稿の説明文（最大4000文字） |
  | `privacy_level` | `"PUBLIC_TO_EVERYONE"` \| `"MUTUAL_FOLLOW_FRIENDS"` \| `"FOLLOWER_OF_CREATOR"` \| `"SELF_ONLY"` | directなら✓ | **既定値を持たない**（監査要件）。`creator.info`の`privacyLevelOptions`に含まれる値のみ可 |
  | `disable_comment` / `disable_duet` / `disable_stitch` | boolean | | directのみ有効。既定false。画像投稿ではduet/stitchは無視 |
  | `brand_content_toggle` | boolean | | 他社のPR（タイアップ）投稿か。既定false |
  | `brand_organic_toggle` | boolean | | 自社の宣伝投稿か。既定false |
  | `is_aigc` | boolean | | AI生成コンテンツの表示。TikTok APIで提供されているフィールドか実装時に確認し、無ければ削除 |
  | `dry_run` | boolean | | |

- 入力検証（境界で落とす。すべて`INVALID_INPUT`）:
  - `mode: "direct"`なのに`privacy_level`が無い。
  - `brand_content_toggle: true`なのに`privacy_level: "SELF_ONLY"`（TikTokのルールで、PR投稿は非公開にできない）。
  - メディアURLが`TIKTOK_MEDIA_URL_PREFIXES`のどれでも始まらない（TikTokの`PULL_FROM_URL`は、
    TikTok Developer Portalで所有確認したドメイン／URLプレフィックスからしか取り込めないため。
    hintに「所有確認済みのメディア置き場にアップロードしてからURLを渡してください」と書く）。
- 監査前の扱い: `TIKTOK_CLIENT_AUDITED`が`"true"`でない場合、`mode: "direct"`は`privacy_level`を
  **`SELF_ONLY`に置き換えて**送信し、応答の`data.notes`に「アプリが監査前のため非公開で投稿しました」と入れる。
- `dry_run: true`: TikTokへは何も送らず、`creator.info`相当の情報（投稿先アカウント名）と送信予定の内容
  （置き換え後の`privacy_level`を含む）をプレビューとして返す。未連携なら`AUTH_EXPIRED`。
- `dry_run: false`: 送信先は次のとおり。いずれも`source_info.source = "PULL_FROM_URL"`。

  | mode × media_type | エンドポイント |
  |---|---|
  | direct × video | `POST /v2/post/publish/video/init/`（`post_info`に`title`, `privacy_level`, `disable_*`, ブランド系フラグ） |
  | inbox × video | `POST /v2/post/publish/inbox/video/init/` |
  | direct × photo | `POST /v2/post/publish/content/init/`（`post_mode: "DIRECT_POST"`, `media_type: "PHOTO"`） |
  | inbox × photo | `POST /v2/post/publish/content/init/`（`post_mode: "MEDIA_UPLOAD"`, `media_type: "PHOTO"`） |

  ベースURLは`https://open.tiktokapis.com`。direct × videoの前には`creator_info/query`を呼び、
  `privacy_level`が選べる値に含まれるか、動画長が上限以内か（分かる範囲で）を確認する。
- 返り値: `{publish_id, mode, media_type, account_name, privacy_level?, notes?}`。
  **投稿は非同期**なので、完了確認は`tiktok.post.status`で行う（このツール内でポーリングしない。
  TikTokの取り込みは数分かかることがあり、MCPの1呼び出しを長く塞がないため）。

### ツール3: `tiktok.post.status`

- **destructive: false**。入力: `publish_id`（必須）。
- `POST https://open.tiktokapis.com/v2/post/publish/status/fetch/` を呼び、
  `{publish_id, status, fail_reason?, post_ids?}`を返す（`status`はTikTokの値をそのまま返す。
  例: `PROCESSING_DOWNLOAD`, `SEND_TO_USER_INBOX`, `PUBLISH_COMPLETE`, `FAILED`）。
- 予約投稿（`vaixio.post.schedule`、`specs/scheduled-posts.md`）から`tiktok.post.create`を呼ぶ場合も、
  完了確認はこのツールで別途行う。

### エラーの正規化（`error-taxonomy`の6値に寄せる）

TikTokの応答は`{data, error: {code, message, log_id}}`形式。`error.code`が`"ok"`以外なら失敗として扱い、
`log_id`は必ずメッセージに含める（TikTokへの問い合わせに必要）。

| TikTokの`error.code`（HTTP） | VAIXIOのcode | hintの例 |
|---|---|---|
| `access_token_invalid`(401), `scope_not_authorized`(401) | `AUTH_EXPIRED` | 再連携URL |
| `rate_limit_exceeded`(429) | `RATE_LIMITED` | 投稿の初期化は1トークンにつき1分6回まで |
| `spam_risk_too_many_posts`(403) | `RATE_LIMITED` | 1アカウントの1日の投稿上限（目安15件、全アプリ共通）に達した。翌日に再試行 |
| `reached_active_user_cap`(403) | `RATE_LIMITED` | アプリの1日の投稿ユーザー数上限。監査前は5人 |
| `unaudited_client_can_only_post_to_private_accounts`(403) | `NOT_ALLOWED` | 監査前はアカウントを非公開にする必要がある |
| `spam_risk_user_banned_from_posting`(403) | `NOT_ALLOWED` | TikTok側でこのアカウントの投稿が制限されている |
| `url_ownership_unverified`(403) | `INVALID_INPUT` | Developer Portalでドメイン/URLプレフィックスの所有確認が必要 |
| `invalid_param`(400) | `INVALID_INPUT` | `error.message`をそのまま添える |
| 5xx | `UPSTREAM_DOWN` | |
| その他 | `UNKNOWN` | `log_id`を添える |

### ダッシュボード

- `interfaces/dashboard-api`の接続一覧（`/dashboard-api/connections`）にTikTokが出るようにし、
  `web/`の連携ページには`/oauth/tiktok/start?customer=<slug>`へのリンクを置くだけにする
  （OAuthフローを`web/`側で再実装しない。CLAUDE.md §12と同じ方針）。

## 既知の制約・スコープ外

- **監査要件の投稿UX（承認画面）はフェーズ2**。フェーズ1だけでは、監査前のため`direct`投稿は非公開になる。
  実運用は`inbox`モード（最後のタップを人がTikTokアプリで行う）を基本にする。
- AIエージェントからAPI経由で「人の承認なし」に公開投稿する使い方が、TikTokのガイドライン上どこまで許されるかは
  未確定。監査申請の前にTikTokへ確認する（フェーズ2のspecで扱う）。
- `FILE_UPLOAD`（動画ファイルを分割してVAIXIOからアップロードする方式）は未対応。フェーズ1は`PULL_FROM_URL`のみで、
  メディアは所有確認済みのドメイン（例: `media.vaixio.<tld>`）に置かれている前提。メディア置き場自体の構築はスコープ外。
- Webhook（投稿状態の通知）は未対応。状態確認は`tiktok.post.status`のポーリングのみ。
- 1つのTikTok Developerアプリ・1組のClient Key/Secretを前提にする。
- 動画の長さ・サイズ・形式の事前チェックは、`creator.info`の最大秒数との比較のみ（URL先の動画を解析しない）。

## TikTok Developer側の準備（ユーザー作業）

1. https://developers.tiktok.com でアプリを作成する（Webサイト、利用規約、プライバシーポリシーのURLが必要）。
2. 製品「Login Kit」と「Content Posting API」を追加する。Content Posting APIでは「Direct Post」を有効にする。
3. Login Kitのリダイレクトに `{VAIXIO_PUBLIC_BASE_URL}/oauth/tiktok/callback` を登録する
   （ngrok等の一時URLは本番には使わない。BACKLOG P2のInstagramの教訓と同じ）。
4. メディア置き場のドメイン（またはURLプレフィックス）を所有確認する。
5. Client Key / Client Secretを`.env`の`TIKTOK_CLIENT_KEY` / `TIKTOK_CLIENT_SECRET`に設定する。
6. 動作確認には、**非公開設定にしたテスト用TikTokアカウント**を使う（監査前は公開アカウントに投稿できない）。

## テスト

- fixtureテスト（`connectors/tiktok/adapter.test.ts`）: 未連携時の`AUTH_EXPIRED` / dry_run / 4つのmode×media_typeの
  送信先とボディ / 監査前の`SELF_ONLY`置き換え / 入力検証3種 / エラー表の各行の正規化 / 未知ツール。
- トークンテスト（`connectors/tiktok/token.test.ts`）: 期限内ならそのまま返す / 期限間近なら更新して
  **新しいrefresh_tokenで保存** / 同じ顧客で2回同時に呼んでも更新APIは1回しか呼ばれない（直列化）/ 更新失敗で`AUTH_EXPIRED`。
- OAuthテスト: startのリダイレクトURL生成、不正stateの拒否、スコープ不足時に保存しないこと。
- smoke（`connectors/tiktok/smoke.test.ts`）: `RUN_SMOKE=1 TIKTOK_SMOKE_CUSTOMER=<slug> npm run smoke -- tiktok`の時だけ、
  `creator.info`と`inbox`モードの画像投稿を実行する。

## 参考資料（実装着手時に最新版を確認する）

- Content Posting API Get Started: https://developers.tiktok.com/doc/content-posting-api-get-started
- Direct Post（動画）: https://developers.tiktok.com/doc/content-posting-api-reference-direct-post
- Upload（下書き送信・動画）: https://developers.tiktok.com/doc/content-posting-api-reference-upload-video
- Photo: https://developers.tiktok.com/doc/content-posting-api-reference-photo-post
- Query Creator Info: https://developers.tiktok.com/doc/content-posting-api-reference-query-creator-info
- Media Transfer Guide: https://developers.tiktok.com/doc/content-posting-api-media-transfer-guide
- Content Sharing Guidelines（監査要件のUX・投稿上限）: https://developers.tiktok.com/doc/content-sharing-guidelines
- トークン管理: https://developers.tiktok.com/doc/oauth-user-access-token-management

## 関連ファイル（実装予定）

- `connectors/tiktok/manifest.json` / `adapter.ts` / `token.ts` / `errors.ts` /
  `schemas/{creator-info,post-create,post-status}.json`（`npm run new-connector tiktok`で生成してから実装）
- `connectors/tiktok/adapter.test.ts` / `token.test.ts` / `smoke.test.ts`
- `interfaces/oauth/tiktok-connect.ts`（`interfaces/mcp/server.ts`で`mountTikTokOAuth`を登録）
- `customers/digitarod/config.yaml`（`allowed_tools`にtiktok系を追加して検証）

## 実装後の差分メモ

2026-11-29 フェーズ1を実装。TikTok公式ドキュメント（参考資料のURL）を実装時に確認し、次の点を反映した。

- **PKCEは付けない**。Web向けLogin Kitでは不要（`code_verifier`はモバイル/デスクトップのみ）。スコープはカンマ区切り。
- **`is_aigc`は存在する**ため残した。動画は`post_info.is_aigc`、画像は`content/init`のトップレベル`is_aigc`。inbox×動画には送れない。
- **画像投稿の`title`は最大90文字**（動画のキャプションは2200文字）。超えたら`INVALID_INPUT`（hintで`description`へ誘導）。
- **inbox×動画は`source_info`しか送れない**（キャプション等は送れない）。`title`等を渡された場合は送らずに`notes`で知らせる。
  inboxで`privacy_level`/`disable_*`を渡された場合も同様（アプリ側でユーザーが決める）。
- **direct×画像でも`creator_info/query`で公開範囲を確認する**（specはdirect×動画のみだったが、
  `privacy_level_option_mismatch`は画像でも起きるため）。動画長の確認はURL先を解析しないため未実施。
- **`brand_content_toggle`と`SELF_ONLY`の検証は、監査前の置き換え後の値で行う**。監査前にPR投稿をdirectで送ると
  必ずTikTokに拒否されるため、境界で落とし、hintで`mode: "inbox"`を案内する。
- **状態確認の投稿IDの項目名はTikTok側の綴りどおり`publicaly_available_post_id`**。int64のため文字列にして`post_ids`で返す。
- **エラー表に追加**: `spam_risk_too_many_pending_share`(受信箱の下書き上限)→`RATE_LIMITED`、
  `privacy_level_option_mismatch`/`invalid_publish_id`/`token_not_authorized_for_specified_publish_id`→`INVALID_INPUT`、
  `app_version_check_failed`(下書き送信はTikTokアプリ31.8以上が必要)→`NOT_ALLOWED`。ドキュメント上`log_id`と`logid`の
  表記揺れがあるため両方読む。`creator_info/query`はHTTP 200でもエラーを返すことがあるため`error.code !== "ok"`で判定する。
- **トークン更新の応答が`{error, error_description, log_id}`の場合**（HTTP 200でも）は失敗として`AUTH_EXPIRED`にする。
- `dry_run`は`ctx.dryRun`に加えて引数の`dry_run: true`も尊重する（`confirm_policy: none`の顧客でも明示的なプレビューを可能にするため）。
  プレビューの投稿先名は連携時に保存した表示名を使う（TikTokへは何も送らない）。
- ファイル構成: `adapter.ts`（ツールの振り分け）/ `post-request.ts`（入力検証とリクエスト組み立て。副作用なし）/
  `api.ts`（HTTP）/ `errors.ts`（正規化）/ `token.ts`。OAuthのstart/callbackはテストしやすいよう
  `buildTikTokAuthorizeUrl`/`handleTikTokCallback`に分けた。連携完了画面に出す表示名はHTMLエスケープする。
- `npm run docs:gen`はWindowsでは`core/registry`の動的importが絶対パスを解決できず失敗する（既存の問題、core凍結のため未修正）。
  Windowsでは`npx vite-node scripts/generate-docs.ts`で代替できる。
