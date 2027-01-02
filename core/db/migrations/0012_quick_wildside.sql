CREATE TABLE "ai_answer_questions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"customer_id" uuid NOT NULL,
	"question" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ai_answer_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"customer_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"history" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"paused_until" timestamp with time zone,
	"day" text NOT NULL,
	"day_count" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_answer_sessions_customer_user_unique" UNIQUE("customer_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "ai_answer_settings" (
	"customer_id" uuid PRIMARY KEY NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"tone" text DEFAULT 'polite' NOT NULL,
	"notify_staff" boolean DEFAULT true NOT NULL,
	"qa" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ai_answer_sources" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"customer_id" uuid NOT NULL,
	"config" jsonb NOT NULL,
	"name" text NOT NULL,
	"content" text NOT NULL,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL,
	"error" text,
	"alerted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "ai_usage" (
	"customer_id" uuid NOT NULL,
	"day" text NOT NULL,
	"purpose" text NOT NULL,
	"count" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "ai_usage_customer_day_purpose_unique" UNIQUE("customer_id","day","purpose")
);
--> statement-breakpoint
ALTER TABLE "ai_answer_questions" ADD CONSTRAINT "ai_answer_questions_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_answer_sessions" ADD CONSTRAINT "ai_answer_sessions_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_answer_settings" ADD CONSTRAINT "ai_answer_settings_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_answer_sources" ADD CONSTRAINT "ai_answer_sources_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_usage" ADD CONSTRAINT "ai_usage_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ai_answer_questions_customer_idx" ON "ai_answer_questions" USING btree ("customer_id","created_at");--> statement-breakpoint
CREATE INDEX "ai_answer_sources_customer_idx" ON "ai_answer_sources" USING btree ("customer_id");