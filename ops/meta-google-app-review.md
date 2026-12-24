# Instagram（Meta）と Google ビジネスプロフィールの公開準備

> 2026-12-24 作成。運営者以外のお店が連携できるようにするための手順と文面。
> 状態は各管理画面で確認したもの。公式の要件は変わるので、出す直前に下の「根拠」を見直す。

## 1. 今の状態

| | Instagram | Google ビジネスプロフィール |
|---|---|---|
| アプリ | Meta の `IGOAuthApp` | Google Cloud の `vaixio-gbp` |
| 公開状態 | 非公開。審査は未申請 | テスト中 |
| 連携できる人 | 役割を付けた人と Instagram テスターだけ | テストユーザーだけ（上限100） |
| 注意 | プライバシーポリシーURL・アイコン・カテゴリが未入力 | テスト中の許可は7日で切れる。使う権限が画面で未宣言 |

## 2. 出す前に決めること・足りないもの

1. **写真投稿の画面を本番に出す。** Meta は「写真投稿を作り、キャプションを付けて公開する」様子の動画と、
   審査担当者が自分で試せる手順を求める。画面は `specs/dashboard-photo-post.md`。本番で1回投稿できてから撮影する。
2. **審査用アカウント。** `demo` は TikTok の審査中なので変えない。Meta 用に別のお店を管理者画面で追加し、
   Instagram だけを有効にする。
3. **事業者の確認。** Meta は事業者の認証を求める。必要な書類は申請画面の案内に従う。
4. **Google の戻り先のドメイン。** 今は `app.srv1084313.hstgr.cloud`。ブランド確認では、使うドメインの所有を
   Search Console で証明する。証明できない時は `vaixio.digitarod.com` の戻り先を足す（TikTok の戻り先は変えない）。

## 3. Meta に入力する内容（英語）

- **Display name**: VAIXIO
- **Privacy Policy URL**: https://vaixio.digitarod.com/privacy?lang=en
- **Terms of Service URL**: https://vaixio.digitarod.com/terms?lang=en
- **Data deletion instructions URL**: https://vaixio.digitarod.com/privacy?lang=en （5章に削除の依頼方法がある）
- **App icon**: 1024×1024（`ops/brand` の画像から作る）
- **Category**: Business に近いもの

### instagram_business_basic

```
VAIXIO is a web dashboard that helps small businesses publish their own social media posts. Each business signs in and connects its own Instagram professional account with Instagram Login. We use instagram_business_basic to read the account ID and username. We show the username on the Connections page so the owner can confirm which account is connected, and we use the ID to publish to that account. We do not read other profiles.
```

### instagram_business_content_publish

```
We use instagram_business_content_publish to publish feed photo posts that the business owner has prepared in VAIXIO. The owner chooses their own photos, writes a caption with hashtags, reviews a summary showing the photos, caption and target account, and presses the post button. VAIXIO then publishes the post to the owner's connected Instagram professional account. For example, a hair salon can publish photos of a finished style with a caption. Without this permission the owner cannot publish from VAIXIO.
```

## 4. Meta の動画の撮り方

本人が普段の Chrome で手で操作し、通しで録画する。自動操作は使わない（TikTok で差し戻された理由と同じ）。
画面が日本語なので、英語の字幕を付けるか、何をしているかを英語で提出欄に書く。

1. VAIXIO にログインする。
2. 「Instagramを連携する」→ Instagram のログイン → 権限の一覧を数秒見せる → 許可。
3. 連携サービスの画面で、Instagram のユーザーネームが出ることを見せる。
4. 「投稿」→「写真」で写真を選び、ハッシュタグ入りの投稿文を書く。投稿先は Instagram だけにする。
5. 「内容を確認」→ 投稿先と投稿文を見せる →「投稿する」→「投稿しました」を見せる。
6. Instagram を開き、投稿が載っていることを見せる。

## 5. Google の手順

1. 「ブランディング」にホームページ・プライバシーポリシー・利用規約のURL、承認済みドメイン、連絡先を入れる。
2. 「データアクセス」に `https://www.googleapis.com/auth/business.manage` を追加する。
   **ここで「機密」に分類されたら審査が必要**（公式の目安は最長10日。権限の理由と、限定公開の YouTube 動画を出す）。
3. 「対象」で「アプリを公開」を押す。
4. 公開後、digitarod の連携をやり直す（テスト中に出た許可は7日の期限のままのことがある）。

### 権限の理由（英語、審査が必要な場合）

```
VAIXIO is a dashboard for small businesses. Each owner connects their own Google Business Profile. We use https://www.googleapis.com/auth/business.manage to list the owner's locations so they can choose where to post, to create posts and add photos to that location as the owner instructs, and to read reviews and publish the owner's replies. The Business Profile APIs offer no narrower scope for these actions. We access only the profiles the connected user manages, and only for these features.
```

## 6. 審査前に試してもらう方法

- Instagram: 管理画面の「アプリの役割」でお店を Instagram テスターに追加し、お店側で招待を承認してもらう。
- Google: テストユーザーに追加する。7日ごとに連携し直しになるので、5章の公開を先に済ませる方がよい。

どちらも試用。本番の開始日は、公開と審査が終わってから約束する。

## 根拠

- https://developers.facebook.com/documentation/instagram-platform/app-review
- https://developers.facebook.com/documentation/development/permissions
- https://developers.google.com/identity/protocols/oauth2/production-readiness/sensitive-scope-verification
- https://support.google.com/cloud/answer/15549945
