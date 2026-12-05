# TikTok アプリ審査（App review）申請キット

> 2026-12-03 作成。TikTok for Developers の「App review」に出すための文面・デモ動画の台本・事前チェック。
> 申請画面の文面は英語で出す（審査担当者向け）。和訳を下に添える。

## 0. 申請前に片付けること（ブロッカー）

| # | 内容 | 状態 |
|---|---|---|
| 1 | **利用規約（Terms of Service）のURL** → https://vaixio.digitarod.com/terms?lang=en （日本語版は /terms） | 作成済み（文面の最終確認が必要） |
| 2 | **プライバシーポリシーをVAIXIO/TikTok連携向けに**。現在の https://digitarod.com/privacy-policy-2 はサイト全般の内容で、TikTokから取得するデータの記載が無い → VAIXIO専用を https://vaixio.digitarod.com/privacy?lang=en に作成 | 作成済み（文面の最終確認が必要） |
| 3 | 審査担当者がログインして試せる **デモ用アカウント** → 顧客 `demo`（`customers/demo/config.yaml`、連携済みアカウント無し）に `tiktok-review@digitarod.com` で登録済み。パスワードは運営者が保管（リポジトリに書かない）。申請の補足欄にログインURL https://vaixio.digitarod.com/login と一緒に記載する | 作成済み |
| 4 | デモ動画撮影時、投稿先TikTokアカウント（Rod Digital）を **非公開アカウント** にしておく（審査前は公開アカウントへ直接投稿できない） | 撮影時に対応 |
| 5 | 直接投稿の運用方針: **直接（公開）投稿は人がダッシュボードの投稿画面で内容を確認した場合のみ**。AIエージェント（MCP/REST）からは下書き（inbox）を基本にする（下の「4. 注意点」） | 方針の決定が必要 |

1・2 は vaixio.digitarod.com 上に VAIXIO 用のページ（/terms, /privacy）として用意するのが分かりやすい。

## 1. App details（アプリ情報）

- **App name**: VAIXIO
- **Category**: Business / Productivity（選択肢に合わせる）
- **Description**（120文字以内）:
  `VAIXIO lets small businesses manage social posts from one dashboard: preview, post, schedule and send drafts to TikTok.`（119文字）
- **Platform**: Web
- **Website URL**: https://vaixio.digitarod.com
- **Terms of Service URL**: https://vaixio.digitarod.com/terms?lang=en
- **Privacy Policy URL**: https://vaixio.digitarod.com/privacy?lang=en

## 2. Products / Scopes（申請する機能と権限）

| Product | Scope | 使い道 |
|---|---|---|
| Login Kit | `user.info.basic` | 連携したアカウントの open_id・表示名・アイコンを表示する |
| Content Posting API（Upload） | `video.upload` | 動画をTikTokアプリの受信箱に下書きとして送る |
| Content Posting API（Direct Post） | `video.publish` | ダッシュボードの投稿画面から、本人が確認した動画を直接投稿・予約投稿する |

- Content Posting API の **Direct Post** をONにする。
- **Verify domains for pull_by_url**: `digitarod.com` が確認済みであること（動画の取得元）。
- Login Kit の Redirect URI: `https://app.srv1084313.hstgr.cloud/oauth/tiktok/callback`
  （`VAIXIO_PUBLIC_BASE_URL` を vaixio.digitarod.com に切り替える場合は、そちらのURIも追加する）

## 3. 「How do the products and scopes work in your app?」欄（英語・そのまま貼る）

```
VAIXIO (https://vaixio.digitarod.com) is a web dashboard for small businesses that manages their social media posting from one place. Each business owner signs in to their own dashboard and connects their own TikTok account with Login Kit.

- user.info.basic: after the owner connects TikTok, we show the connected account's avatar, display name and username on the Connections page and at the top of the Post page, so the owner always knows which account they are posting to.

- video.upload: the owner can send a video to their TikTok inbox as a draft. They finish editing (caption, sounds) and publish it themselves in the TikTok app.

- video.publish: on the Post page the owner enters the URL of their own video (hosted on our verified domain), watches a preview of the video, and chooses the privacy level (no default value, options come from creator_info), whether to allow Comment / Duet / Stitch (all off by default, disabled when the creator has turned them off), and the commercial content disclosure (Your brand / Branded content). They review a summary of everything, see the Music Usage Confirmation (and Branded Content Policy when applicable), and only then press "Post". They can also choose a future date and time; the post is then published at that time exactly as they confirmed it, and they can cancel it from the scheduled posts list before it runs. After posting we show the processing status from the status API.

We only post content that the account owner has selected and confirmed in our UI. Tokens are stored encrypted on our server and are used only for the owner's own account.
```

（和訳）VAIXIOは中小事業者向けのSNS投稿管理ダッシュボード。各事業者が自分のTikTokをLogin Kitで連携する。
user.info.basic は投稿先アカウント（アイコン・表示名・ユーザー名）の表示に使う。video.upload は下書きを受信箱へ送る。
video.publish は投稿画面で、本人が動画をプレビューし、公開範囲（既定値なし）・コメント/デュエット/スティッチ（既定OFF）・
商業コンテンツの開示を選び、確認画面と同意文言を見てから「投稿」を押した場合のみ使う。予約も同じ確認を経て登録し、
実行前に取り消せる。

> 「Tokens are stored encrypted」は確認済み（`core/auth-vault/token-store.ts` が AES-256-GCM で暗号化して保存）。

## 3-1. 補足欄（Notes for reviewer）に書く文面（英語）

```
Test account for the VAIXIO dashboard:
URL: https://vaixio.digitarod.com/login
Email: tiktok-review@digitarod.com
Password: <demo password>
After signing in, open "連携サービス" (Connections) and click "TikTokを連携する" (Connect TikTok) to connect a TikTok account, then open "投稿" (Post). The UI is in Japanese; the demo video has English subtitles for every step.
```

## 3-2. 補足欄が無い場合（短縮版＋テストアカウント、971文字）

申請フォームに Notes for reviewer 欄が無い場合は、3. の代わりにこれを「How do the products and scopes work」欄に貼る
（1000文字制限にも収まる）。`<demo password>` は運営者が入力する。

```
VAIXIO (https://vaixio.digitarod.com) is a web dashboard where small businesses manage their own social media posts. Each owner signs in and connects their own TikTok account with Login Kit.
- user.info.basic: shows the connected account's avatar, name and username so the owner knows where they are posting.
- video.upload: sends the owner's video to their TikTok inbox as a draft; they finish and publish it in the TikTok app.
- video.publish: on the Post page the owner previews their video, chooses the privacy level (no default), Comment/Duet/Stitch (off by default) and commercial content disclosure, reviews a summary with the Music Usage Confirmation, then presses Post. A confirmed post can also be scheduled and cancelled before it runs. We show the status after posting.
We only post content the owner selected and confirmed. Tokens are stored encrypted.
Test account: https://vaixio.digitarod.com/login / tiktok-review@digitarod.com / Password: <demo password>
```

## 4. 注意点（審査で問われやすいこと）

- **人の確認なしの自動公開投稿は、ガイドライン上認められない可能性が高い**。審査のデモとこの文面は
  「ダッシュボードで本人が確認したものだけを投稿する」流れで説明している。実際の運用もこれに合わせる必要がある:
  - AIエージェント（MCP/REST）からの `tiktok.post.create` の `mode: direct` は、審査後も使わない
    （または無効化する）。AIからは `inbox`（下書き）にする。
  - aberikiyaさんの「1日2回」は、**ダッシュボードの投稿画面で本人が1本ずつ確認して予約を登録する** 形にする
    （例: 週に1回、14本分の予約をまとめて登録）。
- 審査前の Sandbox では、直接投稿は非公開アカウントにしかできない（デモ撮影時は Rod Digital を一時的に非公開にする）。
- 画面は日本語なので、デモ動画には **英語の字幕またはナレーション** を付ける。

## 5. デモ動画の台本（1本、3〜5分。英語字幕を付ける）

画面録画（PCのブラウザ）。各ステップで字幕に「何をしているか」を英語で出す。

1. **Sign in** — https://vaixio.digitarod.com/login でログイン。
   字幕: "A business owner signs in to their VAIXIO dashboard."
2. **Connect TikTok** — 「連携サービス」→「TikTokを連携する」→ TikTokの認可画面（スコープ一覧が見える状態で一時停止）→ 許可 →
   ダッシュボードに戻り「TikTok「Rod Digital」を連携しました」と表示。
   字幕: "The owner connects their own TikTok account with Login Kit (user.info.basic, video.upload, video.publish)."
3. **Post page** — 「投稿」を開く。投稿先アカウントのアイコン・表示名・@ユーザー名を見せる。
   字幕: "The Post page shows which TikTok account will receive the post (creator_info)."
4. **Video preview** — 動画URLを貼る → 動画プレビューを数秒再生。
   字幕: "The owner previews the exact video before posting."
5. **Direct post settings** — 「投稿方法: 直接投稿する」→ 公開範囲のプルダウンが未選択であることを見せてから選ぶ →
   コメント/デュエット/スティッチが既定OFFであることを見せ、コメントだけONにする →
   「商業目的のコンテンツです」をON →「あなたのブランド」を選び、ラベル表示の文言を見せる。
   字幕: "Privacy has no default. Interactions are off by default. Commercial content disclosure is available."
6. **Confirm** — 「内容を確認」→ 確認内容の一覧と同意文言（音楽利用確認のリンク）を見せる → 「投稿する」。
   字幕: "The owner reviews a summary and the Music Usage Confirmation, then presses Post."
7. **Status** — 「状態を確認」で処理状況（PUBLISH_COMPLETE）を表示 → TikTokアプリ（スマホ画面の録画でも可）で投稿を見せる。
   字幕: "We show the publishing status. The video is now on the creator's profile."
8. **Schedule** — もう一度、動画URL・設定を入れ、予約日時を入れて「内容を確認」→「予約する」→ 予約一覧に出る → 「取り消す」も見せる。
   字幕: "The owner can schedule a confirmed post and cancel it before it runs."
9. **Draft (Upload)** — 「投稿方法: 下書きとしてTikTokアプリへ送る」で送信 → TikTokアプリの受信箱に届いた通知を見せる。
   字幕: "With video.upload, the video is sent to the TikTok inbox as a draft and the owner publishes it in the app."

撮影前チェック: 0-4（Rod Digital を非公開に）／ 7 で使う動画は短め（30秒以内）にしておくと処理待ちが短い。
撮影後: Rod Digital を公開に戻し、テスト投稿は削除してよい。
