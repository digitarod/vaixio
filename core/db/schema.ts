import { boolean, integer, jsonb, pgTable, text, timestamp, unique, uuid, bigserial } from "drizzle-orm/pg-core";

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
