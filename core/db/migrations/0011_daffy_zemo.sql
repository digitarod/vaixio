CREATE TABLE "reservation_notion" (
	"customer_id" uuid PRIMARY KEY NOT NULL,
	"record" jsonb,
	"record_since" timestamp with time zone,
	"menus" jsonb,
	"menus_synced_at" timestamp with time zone,
	"menus_error" text
);
--> statement-breakpoint
ALTER TABLE "reservations" ADD COLUMN "notion_status" text;--> statement-breakpoint
ALTER TABLE "reservations" ADD COLUMN "notion_page_id" text;--> statement-breakpoint
ALTER TABLE "reservations" ADD COLUMN "notion_tries" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "reservations" ADD COLUMN "notion_next_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "reservation_notion" ADD CONSTRAINT "reservation_notion_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;