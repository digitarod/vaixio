import { boolean, index, integer, jsonb, pgTable, text, timestamp, unique, uuid, bigserial } from "drizzle-orm/pg-core";

/**
 * customers/<name>/config.yaml の射影（projection）。YAMLが今も真実の源であり、
 * ここは core/registry/customer-config.ts が読み込むたびに upsert するだけの
 * ダッシュボード用の参照テーブル（外部キーの土台）。router/registryはこのテーブルを読まない。
 */
export const customers = pgTable("customers", {
  id: uuid("id").primaryKey().defaultRandom(),
  slug: text("slug").notNull().unique(),
  displayName: text("display_name"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * 管理者画面で追加したお店の設定（specs/admin-console.md §2）。DBが唯一の真実の源。
 * 行が無い顧客は、これまで通り customers/<name>/config.yaml で管理する。
 */
export const customerSettings = pgTable("customer_settings", {
  customerId: uuid("customer_id")
    .primaryKey()
    .references(() => customers.id),
  features: jsonb("features").notNull().default([]),
  suspendedAt: timestamp("suspended_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * 顧客側の人間ログイン（MCP/REST用Bearerトークンとは完全に別の信頼領域）。
 */
export const dashboardUsers = pgTable("dashboard_users", {
  id: uuid("id").primaryKey().defaultRandom(),
  customerId: uuid("customer_id")
    .notNull()
    .references(() => customers.id),
  email: text("email").notNull().unique(),
  // Google専用アカウントはパスワードを持たない(specs/dashboard-google-login.md)。
  passwordHash: text("password_hash"),
  googleId: text("google_id").unique(),
  // 運営者（specs/admin-console.md §1）。サーバー上のコマンドでだけ変更する。
  isAdmin: boolean("is_admin").notNull().default(false),
  emailVerifiedAt: timestamp("email_verified_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  lastLoginAt: timestamp("last_login_at", { withTimezone: true }),
});

/** Cookieの値そのものがid。サーバーセッション方式（JWTではない）。 */
export const dashboardSessions = pgTable("dashboard_sessions", {
  id: uuid("id").primaryKey().defaultRandom(),
  dashboardUserId: uuid("dashboard_user_id")
    .notNull()
    .references(() => dashboardUsers.id),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  userAgent: text("user_agent"),
  ip: text("ip"),
});

/**
 * logs/audit/<customer>.jsonl のベストエフォート射影。JSONLが真実の源のまま。
 * ダッシュボードの利用履歴表示はここだけを読む。
 */
export const auditEvents = pgTable("audit_events", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  customerId: uuid("customer_id")
    .notNull()
    .references(() => customers.id),
  toolName: text("tool_name").notNull(),
  argsDigest: text("args_digest").notNull(),
  result: text("result").notNull(),
  dryRun: boolean("dry_run").notNull().default(false),
  latencyMs: text("latency_ms"),
  raw: jsonb("raw"),
  occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * AIエージェントが `vaixio.post.schedule` で登録した「未来の時刻に実行するツール呼び出し」。
 * これ自体が唯一の真実の源（YAML/JSONLの射影ではない）。
 * interfaces/scheduler/scheduled-posts-job.ts がポーリングしてRouter経由で実行する。
 */
export const scheduledPosts = pgTable("scheduled_posts", {
  id: uuid("id").primaryKey().defaultRandom(),
  customerId: uuid("customer_id")
    .notNull()
    .references(() => customers.id),
  toolName: text("tool_name").notNull(),
  args: jsonb("args").notNull(),
  scheduledAt: timestamp("scheduled_at", { withTimezone: true }).notNull(),
  // pending | published | failed | cancelled
  status: text("status").notNull().default("pending"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  publishedAt: timestamp("published_at", { withTimezone: true }),
  errorMessage: text("error_message"),
});

/**
 * LINEで受け取った画像の投稿下書き（specs/line-image-crosspost.md §8）。DBが唯一の真実の源。
 * interfaces/webhooks がスタッフとのやり取り（画像→キャプション→確認→投稿）の状態をここに持つ。
 */
export const linePostDrafts = pgTable("line_post_drafts", {
  id: uuid("id").primaryKey().defaultRandom(),
  customerId: uuid("customer_id")
    .notNull()
    .references(() => customers.id),
  senderId: text("sender_id").notNull(),
  // collecting | awaiting_caption | awaiting_confirm | posting | posted | partially_failed | failed | cancelled | expired
  status: text("status").notNull().default("collecting"),
  caption: text("caption"),
  media: jsonb("media").notNull().default([]),
  results: jsonb("results"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
});

/**
 * ダッシュボード登録用の招待（specs/customer-access.md §1）。1回限り・期限付き。
 * トークン本体は保存せず、SHA-256ハッシュだけを持つ。
 */
export const dashboardInvites = pgTable("dashboard_invites", {
  id: uuid("id").primaryKey().defaultRandom(),
  customerId: uuid("customer_id")
    .notNull()
    .references(() => customers.id),
  tokenHash: text("token_hash").notNull().unique(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  usedAt: timestamp("used_at", { withTimezone: true }),
});

/** 画面で発行したMCP/REST用のトークン（specs/api-settings.md）。本体は保存せず、SHA-256ハッシュと末尾4文字だけを持つ。 */
export const apiTokens = pgTable("api_tokens", {
  id: uuid("id").primaryKey().defaultRandom(),
  customerId: uuid("customer_id")
    .notNull()
    .references(() => customers.id),
  name: text("name").notNull(),
  tokenHash: text("token_hash").notNull().unique(),
  hint: text("hint").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
});

/**
 * ダッシュボードの「LINE設定」（specs/dashboard-line-settings.md §2）。DBが唯一の真実の源。
 * 行がある顧客は config.yaml の line_inbound を使わない。キーは core/auth-vault/secret-box.ts で暗号化済みの値。
 */
export const lineSettings = pgTable("line_settings", {
  customerId: uuid("customer_id")
    .primaryKey()
    .references(() => customers.id),
  channelSecretEnc: text("channel_secret_enc"),
  // トークンを自動で発行する方式（specs/line-easy-connect.md）のチャネルID。以前の長期トークンの方式では空。
  channelId: text("channel_id"),
  // 以前の方式で登録した長期トークン。自動で発行する方式では空。
  accessTokenEnc: text("access_token_enc"),
  botName: text("bot_name"),
  targets: jsonb("targets").notNull().default([]),
  googleLocation: jsonb("google_location"),
  confirm: boolean("confirm").notNull().default(true),
  senderCodeHash: text("sender_code_hash"),
  senderCodeExpiresAt: timestamp("sender_code_expires_at", { withTimezone: true }),
  // 新しい口コミの通知（specs/review-reply.md §2）。空ならオフ。この時刻より後に書かれた口コミだけ知らせる。
  reviewNotifySince: timestamp("review_notify_since", { withTimezone: true }),
  reviewCheckedAt: timestamp("review_checked_at", { withTimezone: true }),
  reviewError: text("review_error"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** LINEから写真を送って投稿できるスタッフ（画面で登録した分）。 */
export const lineSenders = pgTable(
  "line_senders",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id),
    userId: text("user_id").notNull(),
    displayName: text("display_name"),
    // 口コミの返信で、次に届く文章を何として扱うか（write | revise。specs/review-reply.md §3）
    inputMode: text("input_mode"),
    inputReviewId: uuid("input_review_id"),
    inputExpiresAt: timestamp("input_expires_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [unique("line_senders_customer_user_unique").on(table.customerId, table.userId)],
);

/** LINEから届いた通知の転送先（specs/line-webhook-forwarding.md）。届いた内容は保存しない。 */
export const lineDestinations = pgTable(
  "line_destinations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id),
    name: text("name").notNull(),
    url: text("url").notNull(),
    // message | postback | friend | other
    kinds: jsonb("kinds").notNull(),
    includeStaff: boolean("include_staff").notNull().default(false),
    enabled: boolean("enabled").notNull().default(true),
    lastOk: boolean("last_ok"),
    lastDetail: text("last_detail"),
    lastAt: timestamp("last_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [unique("line_destinations_customer_url_unique").on(table.customerId, table.url)],
);

/** LINE予約の受付の設定（specs/line-reservation.md §2）。時刻はすべて日本時間。 */
export const reservationSettings = pgTable("reservation_settings", {
  customerId: uuid("customer_id")
    .primaryKey()
    .references(() => customers.id),
  enabled: boolean("enabled").notNull().default(false),
  // 日曜から土曜の7つ。休みは null、営業日は {open, close}（0時からの分）
  hours: jsonb("hours").notNull(),
  menus: jsonb("menus").notNull().default([]),
  // 空きを調べるカレンダーのID。primary は連携したアカウントの普段のカレンダー
  busyCalendars: jsonb("busy_calendars").notNull().default(["primary"]),
  slotMinutes: integer("slot_minutes").notNull().default(30),
  bufferMinutes: integer("buffer_minutes").notNull().default(0),
  capacity: integer("capacity").notNull().default(1),
  leadHours: integer("lead_hours").notNull().default(3),
  horizonDays: integer("horizon_days").notNull().default(30),
  // お客様が自分で取り消せる締め切り（前日の何時まで）
  cancelHour: integer("cancel_hour").notNull().default(21),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** LINEで受けた予約（specs/line-reservation.md §3）。DBが真実の源。お名前とユーザーIDは予約の日から1年で消す。 */
export const reservations = pgTable(
  "reservations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id),
    userId: text("user_id"),
    guestName: text("guest_name"),
    menuName: text("menu_name").notNull(),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    // holding（カレンダーに登録中） | booked | cancelling | cancelled | failed
    status: text("status").notNull().default("holding"),
    // Notionへの記録（§7）。notionStatus は最後に書いた時の status で、今の status と違えば書き直す
    notionStatus: text("notion_status"),
    notionPageId: text("notion_page_id"),
    notionTries: integer("notion_tries").notNull().default(0),
    notionNextAt: timestamp("notion_next_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("reservations_customer_starts_idx").on(table.customerId, table.startsAt)],
);

/** LINE予約のNotionの記録先と、メニューを読み込む表（specs/line-reservation.md §7）。 */
export const reservationNotion = pgTable("reservation_notion", {
  customerId: uuid("customer_id")
    .primaryKey()
    .references(() => customers.id),
  record: jsonb("record"),
  recordSince: timestamp("record_since", { withTimezone: true }),
  menus: jsonb("menus"),
  menusSyncedAt: timestamp("menus_synced_at", { withTimezone: true }),
  menusError: text("menus_error"),
});

/** 途中の予約（日時を選んだ後）。30分で使えなくなる。 */
export const reservationSessions = pgTable(
  "reservation_sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id),
    userId: text("user_id").notNull(),
    menuId: text("menu_id").notNull(),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    // null の間に届いた文章を、お名前として受け取る
    guestName: text("guest_name"),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (table) => [unique("reservation_sessions_customer_user_unique").on(table.customerId, table.userId)],
);

/** LINEの質問へのAIの自動応答の設定（specs/line-ai-answer.md）。 */
export const aiAnswerSettings = pgTable("ai_answer_settings", {
  customerId: uuid("customer_id")
    .primaryKey()
    .references(() => customers.id),
  enabled: boolean("enabled").notNull().default(false),
  tone: text("tone").notNull().default("polite"),
  notifyStaff: boolean("notify_staff").notNull().default(true),
  // 画面に直接書いた質問と答え
  qa: jsonb("qa").notNull().default([]),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** 自動応答の資料の読み込み先と、最後に読めた内容。 */
export const aiAnswerSources = pgTable(
  "ai_answer_sources",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id),
    config: jsonb("config").notNull(),
    name: text("name").notNull(),
    content: text("content").notNull(),
    syncedAt: timestamp("synced_at", { withTimezone: true }).notNull().defaultNow(),
    // 最後に読めなかった理由。読めたら消す
    error: text("error"),
    // 読めない状態が続いていることを、スタッフに知らせた日時
    alertedAt: timestamp("alerted_at", { withTimezone: true }),
  },
  (table) => [index("ai_answer_sources_customer_idx").on(table.customerId)],
);

/** 自動応答の直前のやり取り（30分）と、応答を休む期限（12時間）、その日の回数。1日で消す。 */
export const aiAnswerSessions = pgTable(
  "ai_answer_sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id),
    userId: text("user_id").notNull(),
    history: jsonb("history").notNull().default([]),
    pausedUntil: timestamp("paused_until", { withTimezone: true }),
    day: text("day").notNull(),
    dayCount: integer("day_count").notNull().default(0),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [unique("ai_answer_sessions_customer_user_unique").on(table.customerId, table.userId)],
);

/** スタッフに引き継いだ質問。誰が送ったかは残さず、30日で消す。 */
export const aiAnswerQuestions = pgTable(
  "ai_answer_questions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id),
    question: text("question").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("ai_answer_questions_customer_idx").on(table.customerId, table.createdAt)],
);

/** AIなどを使った回数。お店・日（日本時間）・用途ごと。上限の確認と、管理者画面の表示に使う。 */
export const aiUsage = pgTable(
  "ai_usage",
  {
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id),
    day: text("day").notNull(),
    purpose: text("purpose").notNull(),
    count: integer("count").notNull().default(0),
  },
  (table) => [unique("ai_usage_customer_day_purpose_unique").on(table.customerId, table.day, table.purpose)],
);

/** LINEで返信するGoogleの口コミ（specs/review-reply.md §5）。本文・名前・案は30日で消し、二重通知を防ぐ番号と状態だけ残す。 */
export const googleReviews = pgTable(
  "google_reviews",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    customerId: uuid("customer_id")
      .notNull()
      .references(() => customers.id),
    locationId: text("location_id").notNull(),
    reviewId: text("review_id").notNull(),
    // new | open | replying | replied | skipped | expired
    status: text("status").notNull().default("new"),
    rating: integer("rating").notNull(),
    reviewerName: text("reviewer_name"),
    comment: text("comment"),
    draft: text("draft"),
    draftRev: integer("draft_rev").notNull().default(0),
    aiCount: integer("ai_count").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [unique("google_reviews_customer_review_unique").on(table.customerId, table.locationId, table.reviewId)],
);
