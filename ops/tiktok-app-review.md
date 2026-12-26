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

## 6. 再提出（2026-12-24 差し戻し）

指摘は1点だけ: 「AIブラウザエージェントや自動操作ツールを使わず、**人が手で操作した**、稼働中のアプリの
最初から最後までの動画を出し直すこと」。文面・規約・権限への指摘は無い。

### 撮り方のルール

- **操作は運営者本人が、普段使っているChromeで行う。** Claudeのブラウザ枠・拡張機能・自動操作は使わない。録画中は終了しておく。
- 1本を通しで録画する。早送り・静止・拡大・つなぎ合わせをしない。言い間違いや待ち時間はそのままでよい。
- アドレスバー（`vaixio.digitarod.com`）とマウスカーソルが常に見えるようにする。
- できれば本人の声で説明する（日本語でよい。英語の説明は提出欄に書く）。合成音声は使わない。
- 上限は1本50MB・5本まで。選んだ権限はすべて動画に映す（公式の App Review Guidelines）。50MBを超えたら画質を下げて書き出す。

### 撮影前

1. TikTokアプリで投稿先アカウント（Rod Digital）を**非公開**にする。
2. 30秒以内のテスト動画のURL（`https://digitarod.com/...mp4`）をメモ帳に用意する。
3. Chromeのウィンドウを1つにし、通知・ブックマークバー・関係ないタブを消す。VAIXIOからログアウトしておく。
4. Snipping Tool（`Win + Shift + R`）で、Chromeのウィンドウ全体を選んで録画する。マイクもオンにする。

### 操作（目安4〜6分）

1. `https://vaixio.digitarod.com/login` を手で入力して開き、ログインする。
2. 「連携サービス」→「TikTokを連携する」→ TikTokの許可画面で権限の一覧を数秒見せる → 許可 → 戻った画面で連携完了を見せる。
3. 「投稿」を開き、投稿先のアイコンと名前をカーソルで指す。
4. 動画URLを貼り、プレビューを再生する。
5. 「投稿方法」を直接投稿にする。公開範囲が未選択なことを見せてから選ぶ。コメントだけONにする。
   「商業目的のコンテンツです」→「あなたのブランド」をONにする。キャプションを手で入力する。
6. 「内容を確認」→ 内容と同意文言を見せる →「投稿する」→「投稿が完了しました」が出るまで待つ。
7. もう一度URLを入れ、「投稿方法」を下書きにして「内容を確認」→ 送信 →「受信箱に下書きが届きました」まで待つ。
8. もう一度URLを入れ、予約日時を入れて「内容を確認」→「予約する」→ 予約一覧で「取り消す」。
9. スマホのTikTokで、投稿がプロフィールにあること・受信箱に下書きが届いていることを見せる
   （スマホの画面録画を2本目として出す。パソコンの録画の直後に撮る）。

### 許可画面だけの追加撮影（2本目）

1本目では、以前に許可済みのためTikTokの許可画面が省略された。一度許可を外してから、連携の部分だけを撮る。

1. TikTokアプリ → 設定とプライバシー → セキュリティと許可 → アプリとサービスの許可 → VAIXIO のアクセスを削除。
2. 録画を始め、ログイン済みの「連携サービス」→「TikTokを連携する」。
3. 許可画面で権限の一覧を5秒ほど見せる → 許可 → 「連携しました」が出たら停止。

### 提出欄に足す英文（本人が手で撮り終えてから貼る）

```
Thank you for the feedback. We have replaced the demo video. The new recordings show a person manually operating the live website (https://vaixio.digitarod.com) in a regular Chrome browser. No AI browser agent or browser automation tool was used. The recordings are not cut or sped up; they were only compressed to fit the file size limit.

Video 1 (desktop, full flow):
0:18 Sign in
0:44 Connect TikTok with Login Kit (user.info.basic)
1:16 Post page showing the target account
2:49 The operator forgot the video URL; the app shows a validation error, and the form is filled in again
3:12 Enter the video URL and preview it, choose privacy (no default) and commercial disclosure
3:41 Review the summary and Music Usage Confirmation, then post (video.publish)
3:59 Status: post completed
4:39 Send a draft to the TikTok inbox (video.upload), 5:26 draft delivered
5:55 Schedule a post, then cancel it at 6:55
Video 2 (desktop, same website): sign in, connect TikTok, and approve the consent screen (0:22) listing the three requested permissions. In video 1 TikTok skipped this screen because access had already been granted.
Video 3 (phone): the post and the draft notification in the TikTok app.
```

文字数制限（1000文字）で入らない場合の短縮版:

```
Thank you for the feedback. The new demo videos show a person manually operating our live website in a regular Chrome browser. No AI browser agent or automation tool was used. The videos are not cut or sped up, only compressed.
Video 1 (desktop): 0:18 sign in; 0:44 connect TikTok (user.info.basic); 3:12 preview, privacy and disclosure settings; 3:41 review and post (video.publish); 4:39 send a draft (video.upload); 5:55 schedule and cancel.
Video 2 (desktop): TikTok consent screen with the three requested permissions (skipped in video 1 because access was already granted).
Video 3 (phone): the post and the draft notification in the TikTok app.
```

入力欄が1つ（1000文字）しか無い場合は、3-2 の文面をこれに置き換える:

```
VAIXIO is a web dashboard where small businesses manage their own social posts.
- user.info.basic: shows the connected account.
- video.upload: sends the owner's video to their TikTok inbox as a draft.
- video.publish: the owner previews the video, sets privacy (no default), interactions and commercial disclosure, reviews it, then posts or schedules it.
New demo videos: a person manually operates our live website in Chrome. No AI agent or automation tool was used. Not cut or sped up, only compressed.
Video 1: 0:18 sign in; 0:44 connect; 3:12 preview and settings; 3:41 review and post (video.publish); 4:39 draft (video.upload); 5:55 schedule, cancel.
Video 2: consent screen with the 3 scopes (skipped in video 1, access already granted).
Video 3 (phone): the post and draft notification in TikTok.
Test account: https://vaixio.digitarod.com/login / tiktok-review@digitarod.com / Password: <demo password>
```

撮影後: Rod Digital を公開に戻す。テスト投稿と下書きは消してよい。

## 7. 2つ目の審査: 直接投稿の監査（Content Posting API Application）

アプリ審査は 2026-12-25 に承認済み。同日、本番用の鍵に切り替え、下書きの送信まで確認した。
公開範囲「自分のみ」以外で直接投稿するには、この監査が別に要る。
申請先: https://developers.tiktok.com/application/content-posting-api （ログインが必要。4ページ）

**2026-12-26 に申請済み。** 回答の目安は2〜4週間（2027-01-09〜01-23ごろ）。状態は Manage apps で確認する。

### 申請前に片付けること

| # | 内容 | 状態 |
|---|---|---|
| 1 | **お店が自分の動画ファイルを選んで投稿できるようにする**。今は `digitarod.com` に置いた動画のURLしか使えず、他のお店は自分の動画を出せない。ガイドラインは「自分やチームが管理するアカウントへの投稿補助だけの道具」を認めていない | 2026-12-25 実装（`specs/dashboard-post.md`）。本番に反映済み（PR #9） |
| 2 | 1 の画面で録画を撮り直す（MP4、3本まで、1本50MBまで） | 2026-12-26 撮影済み（許可画面・直接投稿・完了表示・TikTokへの掲載を確認。4.8MBに圧縮。アドレスバーは映っていない） |
| 3 | 会社名（屋号）を決める | Digitarod（2026-12-25 決定） |

画面の必須項目（投稿先の表示、既定値なしの公開範囲、既定OFFの操作許可、商業コンテンツの開示、同意文言、プレビュー、
状態の表示）は、2026-12-25 にガイドラインとコードを照らし合わせ、満たしていることを確認した。

### 記入内容（英語。1 が終わってから使う）

- **Full Name**: 運営者が入力
- **Organization name**: `Digitarod`
- **Organization website**: `https://vaixio.digitarod.com`
- **Describe your organization's work as it relates to TikTok**:

```
We develop and operate VAIXIO, a web dashboard that helps small businesses in Japan manage their own social media posts. Each business signs in to its own dashboard, connects its own TikTok account with Login Kit, and prepares, previews and publishes its own original videos to that account.
```

- **TikTok representative email address**: 空欄（任意）
- **App ID**: `7714594697578301447`
- **Explain the goal of your application and how Content Posting API integration can be beneficial**:

```
VAIXIO lets small business owners who have little time for social media manage their posts in one place. With the Content Posting API, an owner can select their own video in VAIXIO, preview it, and publish it to their own TikTok account without moving files between devices.

Before every direct post, the owner sees which TikTok account will receive it, chooses the privacy level (no default value), chooses whether to allow Comment, Duet and Stitch (all off by default), and can disclose commercial content. They review a summary with the Music Usage Confirmation and then press Post. They can also schedule a post they have confirmed, and cancel it before it runs. After posting, we show the processing status. We do not add watermarks or logos to the video.
```

- **Daily usage**: `Less than 100`
- **Explain how you determined the daily usage estimate**:

```
VAIXIO is newly launched and businesses join by invitation. We are starting with only a few businesses, and we expect fewer than 100 publishing users per day during the first year. We will contact TikTok before we need a higher cap.
```

- **Screen recording**: 許可画面 → 投稿画面までの操作 → 投稿後の状態表示、の3つを必ず映す
- **Please list the API response data fields that your API client will save in its database**:

```
From the OAuth token response: open_id, access_token, refresh_token, and the expiry time calculated from expires_in (tokens are encrypted at rest with AES-256-GCM).
From user info: display_name.
From the Content Posting API: only the error message when a scheduled post fails, so that we can show the owner the reason. We do not save publish_id or creator_info. publish_id is only shown on the screen while the owner checks the status, and we fetch creator_info each time the Post page is opened.
```

- **Declaration**: 利用規約とガイドラインへの同意。**運営者本人が読んでチェックし、送信する**

### 録画（本人が普段の Chrome で手で操作する。自動操作は使わない）

撮影前: TikTokアプリで Rod Digital を**非公開**にし、VAIXIO へのアクセス許可を一度外す（許可画面を出すため）。
30秒以内の自作の動画を1本、パソコンに用意する。通しで撮り、早送りやつなぎ合わせはしない。

1. `https://vaixio.digitarod.com/login` からログインする。
2. 「連携サービス」→「TikTokを連携する」→ 許可画面を5秒ほど見せる → 許可 → 「連携しました」。
3. 「投稿」→「TikTok動画」。投稿先のアイコンと名前を指す。
4. 動画ファイルを選ぶ → プレビューを再生する → 「動画の準備ができました」を見せる。
5. 投稿方法を「直接投稿する」にする。公開範囲が未選択なことを見せて「自分のみ」を選ぶ。操作の許可が全部OFFなことを見せ、
   コメントだけONにする。「商業目的のコンテンツです」→「あなたのブランド」をONにする。キャプションを入れる。
6. 「内容を確認」→ 内容と同意文言を見せる →「投稿する」→「投稿が完了しました」まで待つ。
7. TikTok で投稿が載っていることを見せる（スマホの録画を2本目にしてもよい）。

撮影後: Rod Digital を公開に戻す。

### 承認された後

VPSの `.env` で `TIKTOK_CLIENT_AUDITED=true` にして `docker compose up -d --no-deps vaixio`。承認前には変えない。
