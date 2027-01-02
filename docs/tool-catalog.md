# VAIXIO ツールカタログ

このファイルは自動生成です。手書きで編集しないでください（`npm run docs:gen` で再生成されます）。

## ai_writer

### `ai_writer.review_reply.suggest`

Googleの口コミへの返信の案をAIで作る。今の案と直しの依頼を渡すと、直した案を返す（返信は公開しない）

- destructive: false
- inputSchema:
```json
{
  "type": "object",
  "properties": {
    "rating": {
      "type": "integer",
      "minimum": 1,
      "maximum": 5,
      "description": "口コミの星の数"
    },
    "comment": {
      "type": "string",
      "maxLength": 5000,
      "description": "口コミの本文。星だけの口コミでは省略する"
    },
    "shop_name": {
      "type": "string",
      "maxLength": 200,
      "description": "店名"
    },
    "current": {
      "type": "string",
      "maxLength": 5000,
      "description": "直す対象の、今の案"
    },
    "instruction": {
      "type": "string",
      "maxLength": 1000,
      "description": "直しの依頼（例: もっと短く）"
    }
  },
  "required": [
    "rating"
  ],
  "additionalProperties": false
}
```

### `ai_writer.answer.suggest`

お店の資料だけをもとに、LINEに届いた質問への答えをAIで作る。AIの自動応答だけで使う

- destructive: false
- inputSchema:
```json
{
  "type": "object",
  "properties": {
    "question": {
      "type": "string",
      "minLength": 1,
      "maxLength": 1000,
      "description": "お客様から届いた文章"
    },
    "knowledge": {
      "type": "string",
      "maxLength": 31000,
      "description": "お店の資料の全文"
    },
    "history": {
      "type": "array",
      "maxItems": 3,
      "description": "直前のやり取り（古い順）",
      "items": {
        "type": "object",
        "properties": {
          "question": {
            "type": "string",
            "maxLength": 1000
          },
          "answer": {
            "type": "string",
            "maxLength": 2000
          }
        },
        "required": [
          "question",
          "answer"
        ],
        "additionalProperties": false
      }
    },
    "shop_name": {
      "type": "string",
      "maxLength": 200,
      "description": "店名"
    },
    "tone": {
      "enum": [
        "polite",
        "friendly"
      ],
      "description": "文章の雰囲気"
    },
    "now": {
      "type": "string",
      "maxLength": 40,
      "description": "今の日時と曜日（日本時間）"
    }
  },
  "required": [
    "question",
    "knowledge"
  ],
  "additionalProperties": false
}
```

## facebook_page

### `facebook_page.post.create`

顧客がOAuthで連携済みのFacebookページのタイムラインにテキスト投稿(任意で画像1枚またはリンク)を作成する

- destructive: true
- inputSchema:
```json
{
  "type": "object",
  "properties": {
    "message": {
      "type": "string",
      "description": "投稿本文",
      "minLength": 1,
      "maxLength": 5000
    },
    "image_url": {
      "type": "string",
      "format": "uri",
      "description": "添付する画像1枚の公開アクセス可能なURL(任意)"
    },
    "link": {
      "type": "string",
      "format": "uri",
      "description": "添付するリンクURL(任意。image_urlと同時指定はしない想定)"
    },
    "dry_run": {
      "type": "boolean",
      "description": "destructive:true のため router が必須化する（confirm_policy: dry_run_first）。true の場合はFacebookへ投稿せずプレビューのみ返す"
    }
  },
  "required": [
    "message"
  ],
  "additionalProperties": false
}
```

## google_business_profile

### `google_business_profile.location.list`

顧客がOAuthで連携済みのGoogleビジネスプロフィール上のビジネス拠点(location)一覧を取得する。review系ツールに必要なaccountId/locationIdの特定に使う

- destructive: false
- inputSchema:
```json
{
  "type": "object",
  "properties": {},
  "required": [],
  "additionalProperties": false
}
```

### `google_business_profile.review.list`

指定したビジネス拠点に投稿された口コミ(レビュー)一覧を取得する

- destructive: false
- inputSchema:
```json
{
  "type": "object",
  "properties": {
    "accountId": {
      "type": "string",
      "description": "google_business_profile.location.list で取得したaccountId"
    },
    "locationId": {
      "type": "string",
      "description": "google_business_profile.location.list で取得したlocationId"
    },
    "pageSize": {
      "type": "integer",
      "description": "取得件数の上限(省略時は20、最大50)",
      "minimum": 1,
      "maximum": 50
    }
  },
  "required": [
    "accountId",
    "locationId"
  ],
  "additionalProperties": false
}
```

### `google_business_profile.review.reply`

指定した口コミ(レビュー)に返信/返信内容を更新する

- destructive: true
- inputSchema:
```json
{
  "type": "object",
  "properties": {
    "accountId": {
      "type": "string",
      "description": "google_business_profile.location.list で取得したaccountId"
    },
    "locationId": {
      "type": "string",
      "description": "google_business_profile.location.list で取得したlocationId"
    },
    "reviewId": {
      "type": "string",
      "description": "google_business_profile.review.list で取得したレビューID"
    },
    "comment": {
      "type": "string",
      "description": "返信本文(最大4096文字)。既に返信済みの場合は上書き更新される",
      "maxLength": 4096
    },
    "dry_run": {
      "type": "boolean",
      "description": "destructive:true のため router が必須化する（confirm_policy: dry_run_first）。true の場合は実際に返信せずプレビューのみ返す"
    }
  },
  "required": [
    "accountId",
    "locationId",
    "reviewId",
    "comment"
  ],
  "additionalProperties": false
}
```

### `google_business_profile.post.create`

ビジネス拠点に投稿（ローカル投稿・最新情報）を作成する。写真は公開URLで1枚まで

- destructive: true
- inputSchema:
```json
{
  "type": "object",
  "properties": {
    "account_id": {
      "type": "string",
      "pattern": "^[0-9]+$",
      "description": "google_business_profile.location.list で得たaccountId"
    },
    "location_id": {
      "type": "string",
      "pattern": "^[0-9]+$",
      "description": "google_business_profile.location.list で得たlocationId"
    },
    "summary": {
      "type": "string",
      "minLength": 1,
      "maxLength": 1500,
      "description": "投稿本文（最大1500文字）"
    },
    "photo_url": {
      "type": "string",
      "format": "uri",
      "description": "投稿に付ける写真の公開HTTPS URL（1枚）。Googleが取りに来る"
    },
    "dry_run": {
      "type": "boolean",
      "description": "destructive:true のため router が必須化する（confirm_policy: dry_run_first）。true の場合Googleへは送信せずプレビューのみ返す"
    }
  },
  "required": [
    "account_id",
    "location_id",
    "summary"
  ],
  "additionalProperties": false
}
```

### `google_business_profile.photo.add`

ビジネスプロフィールの「写真」に画像を追加する（カテゴリ: その他/ADDITIONAL）

- destructive: true
- inputSchema:
```json
{
  "type": "object",
  "properties": {
    "account_id": {
      "type": "string",
      "pattern": "^[0-9]+$",
      "description": "google_business_profile.location.list で得たaccountId"
    },
    "location_id": {
      "type": "string",
      "pattern": "^[0-9]+$",
      "description": "google_business_profile.location.list で得たlocationId"
    },
    "photo_url": {
      "type": "string",
      "format": "uri",
      "description": "追加する写真の公開HTTPS URL。Googleが取りに来る"
    },
    "dry_run": {
      "type": "boolean",
      "description": "destructive:true のため router が必須化する（confirm_policy: dry_run_first）。true の場合Googleへは送信せずプレビューのみ返す"
    }
  },
  "required": [
    "account_id",
    "location_id",
    "photo_url"
  ],
  "additionalProperties": false
}
```

## google_calendar

### `google_calendar.freebusy.query`

お店のGoogleカレンダーで、予定が入っている時間帯だけを調べる（予定の中身は取得しない）。LINE予約の流れの中だけで使う

- destructive: false
- inputSchema:
```json
{
  "type": "object",
  "properties": {
    "calendar_ids": {
      "type": "array",
      "minItems": 1,
      "maxItems": 5,
      "items": {
        "type": "string",
        "minLength": 1,
        "maxLength": 200
      },
      "description": "空きを調べるカレンダーのID。primary は連携したアカウントの普段のカレンダー"
    },
    "time_min": {
      "type": "string",
      "description": "調べる期間の始まり（ISO 8601）"
    },
    "time_max": {
      "type": "string",
      "description": "調べる期間の終わり（ISO 8601）"
    }
  },
  "required": [
    "calendar_ids",
    "time_min",
    "time_max"
  ],
  "additionalProperties": false
}
```

### `google_calendar.event.create`

VAIXIOが作った「VAIXIO予約」カレンダーに予約を登録する。LINE予約の流れの中だけで使う

- destructive: true
- inputSchema:
```json
{
  "type": "object",
  "properties": {
    "event_id": {
      "type": "string",
      "pattern": "^[0-9a-v]{5,64}$",
      "description": "予定のID。同じIDで2回呼んでも1件しか登録しない"
    },
    "summary": {
      "type": "string",
      "minLength": 1,
      "maxLength": 200
    },
    "description": {
      "type": "string",
      "maxLength": 1000
    },
    "start": {
      "type": "string",
      "description": "始まり（ISO 8601）"
    },
    "end": {
      "type": "string",
      "description": "終わり（ISO 8601）"
    },
    "dry_run": {
      "type": "boolean",
      "description": "true なら登録せずプレビューのみ返す"
    }
  },
  "required": [
    "event_id",
    "summary",
    "start",
    "end"
  ],
  "additionalProperties": false
}
```

### `google_calendar.event.delete`

「VAIXIO予約」カレンダーから予約を消す。LINE予約の流れの中だけで使う

- destructive: true
- inputSchema:
```json
{
  "type": "object",
  "properties": {
    "event_id": {
      "type": "string",
      "pattern": "^[0-9a-v]{5,64}$"
    },
    "dry_run": {
      "type": "boolean",
      "description": "true なら消さずプレビューのみ返す"
    }
  },
  "required": [
    "event_id"
  ],
  "additionalProperties": false
}
```

## google_sheets

### `google_sheets.sheet.read`

「リンクを知っている全員が閲覧できる」スプレッドシートの、リンクで開いているシートを読む。AIの自動応答の資料だけで使う

- destructive: false
- inputSchema:
```json
{
  "type": "object",
  "properties": {
    "url": {
      "type": "string",
      "minLength": 1,
      "maxLength": 500,
      "description": "スプレッドシートの共有リンク"
    }
  },
  "required": [
    "url"
  ],
  "additionalProperties": false
}
```

## instagram

### `instagram.post.create`

顧客がOAuthで連携済みのInstagramアカウントのフィードに画像/動画+キャプションを投稿する（Meta Graph API直接呼び出し）

- destructive: true
- inputSchema:
```json
{
  "type": "object",
  "properties": {
    "caption": {
      "type": "string",
      "description": "投稿キャプション。最大2200文字（最初の125文字だけが折り畳み前に表示される）",
      "maxLength": 2200
    },
    "media": {
      "type": "array",
      "description": "フィード投稿の添付メディア。1枚なら単一投稿、2枚以上でカルーセル（最大10枚）",
      "minItems": 1,
      "maxItems": 10,
      "items": {
        "type": "object",
        "properties": {
          "url": {
            "type": "string",
            "format": "uri",
            "description": "公開アクセス可能なCDN URL（Google Drive/Dropbox/OneDriveの共有リンクは不可）"
          },
          "type": {
            "type": "string",
            "enum": [
              "image",
              "video"
            ]
          }
        },
        "required": [
          "url",
          "type"
        ],
        "additionalProperties": false
      }
    },
    "first_comment": {
      "type": "string",
      "description": "投稿直後に自動で付けるコメント（任意）"
    },
    "dry_run": {
      "type": "boolean",
      "description": "destructive:true のため router が必須化する（confirm_policy: dry_run_first）。true の場合 Instagram へは投稿せずプレビューのみ返す"
    }
  },
  "required": [
    "caption",
    "media"
  ],
  "additionalProperties": false
}
```

## line

### `line.message.send`

指定ユーザー/グループ/ルームにLINEメッセージ(テキスト)をpushで送信する

- destructive: true
- inputSchema:
```json
{
  "type": "object",
  "properties": {
    "to": {
      "type": "string",
      "description": "送信先のLINE userId / groupId / roomId"
    },
    "message": {
      "type": "string",
      "description": "送信するテキストメッセージ",
      "maxLength": 5000
    },
    "quick_reply": {
      "type": "array",
      "maxItems": 13,
      "description": "クイックリプライボタン。postback_dataを指定するとpostbackアクション、無ければtextを送るメッセージアクション",
      "items": {
        "type": "object",
        "properties": {
          "label": {
            "type": "string",
            "maxLength": 20
          },
          "postback_data": {
            "type": "string",
            "maxLength": 300
          },
          "text": {
            "type": "string",
            "maxLength": 300
          }
        },
        "required": [
          "label"
        ],
        "additionalProperties": false
      }
    },
    "buttons": {
      "type": "object",
      "description": "トークに残るボタン（4つまで）。本文の後に、textを添えた別の吹き出しで表示する",
      "properties": {
        "text": {
          "type": "string",
          "maxLength": 160
        },
        "items": {
          "type": "array",
          "minItems": 1,
          "maxItems": 4,
          "items": {
            "type": "object",
            "properties": {
              "label": {
                "type": "string",
                "maxLength": 20
              },
              "postback_data": {
                "type": "string",
                "maxLength": 300
              },
              "text": {
                "type": "string",
                "maxLength": 300
              }
            },
            "required": [
              "label"
            ],
            "additionalProperties": false
          }
        }
      },
      "required": [
        "text",
        "items"
      ],
      "additionalProperties": false
    },
    "dry_run": {
      "type": "boolean",
      "description": "destructive:true のため router が必須化する（confirm_policy: dry_run_first）。true の場合 LINE へは送信せずプレビューのみ返す"
    }
  },
  "required": [
    "to",
    "message"
  ],
  "additionalProperties": false
}
```

### `line.profile.get`

指定ユーザーのLINEプロフィール(表示名・アイコン等)を取得する

- destructive: false
- inputSchema:
```json
{
  "type": "object",
  "properties": {
    "userId": {
      "type": "string",
      "description": "プロフィールを取得する対象のLINE userId"
    }
  },
  "required": [
    "userId"
  ],
  "additionalProperties": false
}
```

### `line.content.save`

LINEで受け取った画像メッセージをContent APIで取得し、Instagram/Googleビジネスプロフィールが取りに来られる期限付きの公開URLを発行する（JPEG/PNG、10MBまで）

- destructive: false
- inputSchema:
```json
{
  "type": "object",
  "properties": {
    "message_id": {
      "type": "string",
      "pattern": "^[0-9]+$",
      "description": "LINE Webhookのmessageイベントで受け取った画像メッセージのid"
    },
    "ttl_minutes": {
      "type": "integer",
      "minimum": 1,
      "maximum": 10080,
      "description": "公開URLの有効期限（分）。省略時48時間。最長7日"
    }
  },
  "required": [
    "message_id"
  ],
  "additionalProperties": false
}
```

### `line.message.reply`

Webhookで受け取ったreply tokenでテキストを返信する（通数を消費しない）。クイックリプライボタンを付けられる

- destructive: true
- inputSchema:
```json
{
  "type": "object",
  "properties": {
    "reply_token": {
      "type": "string",
      "description": "Webhookイベントで受け取ったreplyToken（一度だけ・短時間のみ有効）"
    },
    "message": {
      "type": "string",
      "description": "返信するテキストメッセージ",
      "maxLength": 5000
    },
    "quick_reply": {
      "type": "array",
      "maxItems": 13,
      "description": "クイックリプライボタン。postback_dataを指定するとpostbackアクション、無ければtextを送るメッセージアクション",
      "items": {
        "type": "object",
        "properties": {
          "label": {
            "type": "string",
            "maxLength": 20
          },
          "postback_data": {
            "type": "string",
            "maxLength": 300
          },
          "text": {
            "type": "string",
            "maxLength": 300
          }
        },
        "required": [
          "label"
        ],
        "additionalProperties": false
      }
    },
    "buttons": {
      "type": "object",
      "description": "トークに残るボタン（4つまで）。本文の後に、textを添えた別の吹き出しで表示する",
      "properties": {
        "text": {
          "type": "string",
          "maxLength": 160
        },
        "items": {
          "type": "array",
          "minItems": 1,
          "maxItems": 4,
          "items": {
            "type": "object",
            "properties": {
              "label": {
                "type": "string",
                "maxLength": 20
              },
              "postback_data": {
                "type": "string",
                "maxLength": 300
              },
              "text": {
                "type": "string",
                "maxLength": 300
              }
            },
            "required": [
              "label"
            ],
            "additionalProperties": false
          }
        }
      },
      "required": [
        "text",
        "items"
      ],
      "additionalProperties": false
    },
    "dry_run": {
      "type": "boolean",
      "description": "destructive:true のため router が必須化する（confirm_policy: dry_run_first）。true の場合 LINE へは送信せずプレビューのみ返す"
    }
  },
  "required": [
    "reply_token",
    "message"
  ],
  "additionalProperties": false
}
```

## notion

### `notion.source.list`

お店がNotionの許可画面で選んだ表（データソース）の一覧。LINE予約の設定の中だけで使う

- destructive: false
- inputSchema:
```json
{
  "type": "object",
  "properties": {},
  "additionalProperties": false
}
```

### `notion.source.get`

表の列の名前・種類・選択肢。LINE予約の設定の中だけで使う

- destructive: false
- inputSchema:
```json
{
  "type": "object",
  "properties": {
    "source_id": {
      "type": "string",
      "pattern": "^[0-9a-fA-F-]{32,36}$",
      "description": "表（データソース）のID"
    }
  },
  "required": [
    "source_id"
  ],
  "additionalProperties": false
}
```

### `notion.row.query`

表の行を、指定した列だけ読む。LINE予約のメニューの読み込みだけで使う

- destructive: false
- inputSchema:
```json
{
  "type": "object",
  "properties": {
    "source_id": {
      "type": "string",
      "pattern": "^[0-9a-fA-F-]{32,36}$",
      "description": "表（データソース）のID"
    },
    "column_ids": {
      "type": "array",
      "items": {
        "type": "string",
        "minLength": 1
      },
      "minItems": 1,
      "maxItems": 10,
      "description": "読む列のID"
    }
  },
  "required": [
    "source_id",
    "column_ids"
  ],
  "additionalProperties": false
}
```

### `notion.row.save`

表に1行を書く。同じキーの行があれば書き換える。LINE予約の記録だけで使う

- destructive: true
- inputSchema:
```json
{
  "type": "object",
  "properties": {
    "source_id": {
      "type": "string",
      "pattern": "^[0-9a-fA-F-]{32,36}$",
      "description": "表（データソース）のID"
    },
    "row_id": {
      "type": "string",
      "pattern": "^[0-9a-fA-F-]{32,36}$",
      "description": "前に書いた行のID。あればその行を書き換える"
    },
    "key_column": {
      "type": "string",
      "minLength": 1,
      "description": "同じ行かどうかを見分ける列のID。values にも含める"
    },
    "values": {
      "type": "array",
      "minItems": 1,
      "maxItems": 10,
      "items": {
        "type": "object",
        "properties": {
          "column_id": {
            "type": "string",
            "minLength": 1
          },
          "text": {
            "type": "string",
            "maxLength": 1000
          },
          "start": {
            "type": "string",
            "description": "日付の列の始まり（ISO 8601）"
          },
          "end": {
            "type": "string",
            "description": "日付の列の終わり（ISO 8601）"
          }
        },
        "required": [
          "column_id"
        ],
        "additionalProperties": false
      }
    },
    "dry_run": {
      "type": "boolean",
      "description": "true なら書かずにプレビューのみ返す"
    }
  },
  "required": [
    "source_id",
    "key_column",
    "values"
  ],
  "additionalProperties": false
}
```

## tiktok

### `tiktok.creator.info`

連携済みTikTokアカウント（投稿先）の情報を取得する。投稿前に必ず呼び、投稿先のアカウント名・選べる公開範囲(privacyLevelOptions)・コメント/デュエット/スティッチの可否・動画の最大秒数を確認する

- destructive: false
- inputSchema:
```json
{
  "type": "object",
  "properties": {},
  "required": [],
  "additionalProperties": false
}
```

### `tiktok.post.create`

TikTokに動画または画像を投稿する。mode=inbox はTikTokアプリの受信箱へ下書き送信（最後の投稿操作は人がアプリで行う）、mode=direct は直接投稿。投稿は非同期で、完了確認は tiktok.post.status で行う。アプリが監査前の間、direct は自動で非公開(SELF_ONLY)になる

- destructive: true
- inputSchema:
```json
{
  "type": "object",
  "properties": {
    "mode": {
      "type": "string",
      "enum": [
        "inbox",
        "direct"
      ],
      "description": "inbox=TikTokアプリの受信箱へ下書き送信（ユーザーがアプリで仕上げて投稿）。direct=直接投稿（アプリが監査前の間は非公開になる）"
    },
    "media_type": {
      "type": "string",
      "enum": [
        "video",
        "photo"
      ]
    },
    "video_url": {
      "type": "string",
      "format": "uri",
      "description": "media_type=video のとき必須。所有確認済みドメイン上の動画の公開URL"
    },
    "photo_urls": {
      "type": "array",
      "items": {
        "type": "string",
        "format": "uri"
      },
      "minItems": 1,
      "maxItems": 35,
      "description": "media_type=photo のとき必須。所有確認済みドメイン上の画像の公開URL（1〜35件）"
    },
    "photo_cover_index": {
      "type": "integer",
      "minimum": 0,
      "description": "画像投稿のカバー画像のインデックス（0始まり、省略時0）"
    },
    "title": {
      "type": "string",
      "maxLength": 2200,
      "description": "動画: キャプション（最大2200文字。inboxモードの動画では使われない）。画像: タイトル（最大90文字）"
    },
    "description": {
      "type": "string",
      "maxLength": 4000,
      "description": "画像投稿の説明文（最大4000文字）"
    },
    "privacy_level": {
      "type": "string",
      "enum": [
        "PUBLIC_TO_EVERYONE",
        "MUTUAL_FOLLOW_FRIENDS",
        "FOLLOWER_OF_CREATOR",
        "SELF_ONLY"
      ],
      "description": "mode=direct のとき必須（既定値なし）。tiktok.creator.info の privacyLevelOptions に含まれる値のみ可"
    },
    "disable_comment": {
      "type": "boolean",
      "description": "directのみ有効。既定false"
    },
    "disable_duet": {
      "type": "boolean",
      "description": "direct×動画のみ有効。既定false"
    },
    "disable_stitch": {
      "type": "boolean",
      "description": "direct×動画のみ有効。既定false"
    },
    "brand_content_toggle": {
      "type": "boolean",
      "description": "他社のPR（タイアップ）投稿か。既定false。trueのとき privacy_level に SELF_ONLY は使えない"
    },
    "brand_organic_toggle": {
      "type": "boolean",
      "description": "自社の宣伝投稿か。既定false"
    },
    "is_aigc": {
      "type": "boolean",
      "description": "AI生成コンテンツとして表示するか。既定false"
    },
    "dry_run": {
      "type": "boolean",
      "description": "destructive:true のため router が必須化する（confirm_policy: dry_run_first）。true の場合はTikTokへ送らずプレビューのみ返す"
    }
  },
  "required": [
    "mode",
    "media_type"
  ],
  "additionalProperties": false
}
```

### `tiktok.post.status`

tiktok.post.create が返した publish_id の投稿状態（PROCESSING_DOWNLOAD / SEND_TO_USER_INBOX / PUBLISH_COMPLETE / FAILED など）を取得する

- destructive: false
- inputSchema:
```json
{
  "type": "object",
  "properties": {
    "publish_id": {
      "type": "string",
      "description": "tiktok.post.create の返り値の publish_id",
      "minLength": 1,
      "maxLength": 64
    }
  },
  "required": [
    "publish_id"
  ],
  "additionalProperties": false
}
```

## vaixio

### `vaixio.health`

全コネクタの healthCheck を一括実行し、ハブ自身の稼働状態も含めて返す

- destructive: false
- inputSchema:
```json
{
  "type": "object",
  "properties": {},
  "required": []
}
```

### `vaixio.errors.recent`

直近エラー一覧を error_code 別集計つきで返す

- destructive: false
- inputSchema:
```json
{
  "type": "object",
  "properties": {
    "limit": {
      "type": "number",
      "description": "取得件数(既定20)"
    }
  },
  "required": []
}
```

### `vaixio.trace.get`

trace_id を指定して該当リクエストの全ログを取得する

- destructive: false
- inputSchema:
```json
{
  "type": "object",
  "properties": {
    "trace_id": {
      "type": "string"
    }
  },
  "required": [
    "trace_id"
  ]
}
```

### `vaixio.replay`

フライトレコーダの記録を dry-run で再実行する

- destructive: false
- inputSchema:
```json
{
  "type": "object",
  "properties": {
    "trace_id": {
      "type": "string"
    }
  },
  "required": [
    "trace_id"
  ]
}
```

### `vaixio.connector.smoke`

指定コネクタの実API疎通テストを実行する

- destructive: false
- inputSchema:
```json
{
  "type": "object",
  "properties": {
    "platform": {
      "type": "string"
    }
  },
  "required": [
    "platform"
  ]
}
```

### `vaixio.post.schedule`

指定したツール呼び出しを未来の時刻に予約する。実行時刻になったら自動でRouter経由で実行される

- destructive: true
- inputSchema:
```json
{
  "type": "object",
  "properties": {
    "tool_name": {
      "type": "string",
      "description": "予約実行したいツール名(例: instagram.post.create)"
    },
    "args": {
      "type": "object",
      "description": "そのツールに渡す引数"
    },
    "scheduled_at": {
      "type": "string",
      "description": "実行時刻(ISO8601、未来の日時)"
    },
    "dry_run": {
      "type": "boolean",
      "description": "destructive:true のため必須。trueなら登録せずプレビューのみ返す"
    }
  },
  "required": [
    "tool_name",
    "args",
    "scheduled_at"
  ]
}
```

### `vaixio.post.schedule.list`

自分(呼び出し元顧客)の予約投稿一覧を、予約時刻の昇順で返す

- destructive: false
- inputSchema:
```json
{
  "type": "object",
  "properties": {},
  "required": []
}
```

### `vaixio.post.schedule.cancel`

自分(呼び出し元顧客)の予約投稿のうち、まだ実行前(pending)のものを取り消す

- destructive: false
- inputSchema:
```json
{
  "type": "object",
  "properties": {
    "id": {
      "type": "string",
      "description": "vaixio.post.schedule.list で取得したid"
    }
  },
  "required": [
    "id"
  ]
}
```

