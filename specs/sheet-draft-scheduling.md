# 表計算（GAS）からのTikTok下書き予約

> 2026-12-26 実装。GAS側のコードはお店ごとの資産なので、このリポジトリには置かない。

## 目的

お店の投稿計画がGoogleスプレッドシートにある場合に、GASがVAIXIOのREST APIを呼び、TikTokの下書きを毎日決まった本数だけ
予約する。運営者が画面から1本ずつ登録する手間をなくす。

## 全体の流れ

1. GASが15分ごとに計画シートを読み、予定時刻まで24時間を切った行（1日の上限は既定3件）を選ぶ。
2. 1件ずつ試し実行（`tiktok.post.create` の `dry_run: true`）で動画URLなどを確かめる。
3. `vaixio.post.schedule` で時刻を指定して予約し、返ってきた予約IDをシートに書く。
4. 時刻になるとVAIXIOがTikTokへ下書きを送る。GASが止まっていても、登録済みの予約は動く。
5. GASが `vaixio.post.schedule.list` を読み、結果をシートに反映する。失敗はメールで知らせる。
6. 下書きが届いたら、GASがキャプションをメールで送る。運営者はTikTokアプリで下書きを開き、キャプションを貼って公開する。

## API（既存のものを使う）

`POST /v1/customers/<顧客ID>/tools/<ツール名>`、`Authorization: Bearer <お店のトークン>`、本文は引数のJSON。

予約の例:

```json
{
  "tool_name": "tiktok.post.create",
  "args": { "mode": "inbox", "media_type": "video", "video_url": "https://media.example.com/movie/a.mp4" },
  "scheduled_at": "2027-01-01T08:00:00+09:00",
  "dry_run": false
}
```

- 動画は、TikTokで所有を確認したドメインに置いたMP4/MOVのURLを渡す（`TIKTOK_MEDIA_URL_PREFIXES` に置き場を足す）。
  リダイレクトは不可。送信が終わるまで消さない。
- トークンはGASのスクリプトプロパティに置く。シートやコードには書かない。

## 二重登録を防ぐ

- 予約の前に一覧を読み、同じ `video_url` の予約が `pending` か `published` なら登録しない。一覧が読めない時は何も登録しない。
- 登録中はシートの状態を「処理中」にする。応答を受け取れなかった時は、次の実行で一覧と照らし、動画と時刻が同じ予約があればそのIDを使い、なければ登録し直す。
- `failed` は自動で再送しない。人が原因を確かめ、状態を空欄に戻した時だけ登録し直す。

## 本数の上限

- 1日の本数は設定値（既定3、最大4）。TikTokの上限は、未処理の下書きが24時間で5件。残りはやり直しのために空けておく。

## 届いたかどうかの確認

予約は、TikTokが受け付けた時点で `published` になる。その後TikTokが動画を取り込めないことがあるため、VAIXIOが続けて確かめる。

- `tiktok.post.create` の予約を実行した後、`tiktok.post.status` を最大10分確かめる。TikTokが失敗と返したら `failed` にし、理由を残す。
- 10分で結果が出ない時は `published` のままにし、ログに残す。
- `publish_id` は確認の間だけメモリに持ち、保存しない（審査で「保存しない」と回答している）。
- 確認中にVAIXIOが再起動した時は、確認をやめて `published` のままにする。
- GASは、結果が変わらなくなる予定時刻の12分後から反映する。

## 既知の制約・スコープ外

- 下書きにはキャプション、公開範囲、AI生成の表示を付けられない（TikTokの仕様）。どれもアプリで公開する時に設定する。
- 自動で公開はしない。直接投稿は、TikTokの監査に通った後に別途検討する。
- 同じ仕組みで他のSNSへ予約することは、この仕様に含めない。

## 関連ファイル

- `interfaces/scheduler/tiktok-delivery-check.ts` / `interfaces/rest/mount.ts` / `specs/scheduled-posts.md` / `specs/tiktok-connector.md`
