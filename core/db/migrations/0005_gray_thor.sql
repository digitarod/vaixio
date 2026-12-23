CREATE TABLE "line_senders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"customer_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"display_name" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "line_senders_customer_user_unique" UNIQUE("customer_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "line_settings" (
	"customer_id" uuid PRIMARY KEY NOT NULL,
	"channel_secret_enc" text,
	"access_token_enc" text,
	"bot_name" text,
	"targets" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"google_location" jsonb,
	"confirm" boolean DEFAULT true NOT NULL,
	"sender_code_hash" text,
	"sender_code_expires_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "line_senders" ADD CONSTRAINT "line_senders_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "line_settings" ADD CONSTRAINT "line_settings_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;