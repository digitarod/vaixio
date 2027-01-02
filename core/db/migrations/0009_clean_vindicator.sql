CREATE TABLE "google_reviews" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"customer_id" uuid NOT NULL,
	"location_id" text NOT NULL,
	"review_id" text NOT NULL,
	"status" text DEFAULT 'new' NOT NULL,
	"rating" integer NOT NULL,
	"reviewer_name" text,
	"comment" text,
	"draft" text,
	"draft_rev" integer DEFAULT 0 NOT NULL,
	"ai_count" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "google_reviews_customer_review_unique" UNIQUE("customer_id","location_id","review_id")
);
--> statement-breakpoint
ALTER TABLE "line_senders" ADD COLUMN "input_mode" text;--> statement-breakpoint
ALTER TABLE "line_senders" ADD COLUMN "input_review_id" uuid;--> statement-breakpoint
ALTER TABLE "line_senders" ADD COLUMN "input_expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "line_settings" ADD COLUMN "review_notify_since" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "line_settings" ADD COLUMN "review_checked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "line_settings" ADD COLUMN "review_error" text;--> statement-breakpoint
ALTER TABLE "google_reviews" ADD CONSTRAINT "google_reviews_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;