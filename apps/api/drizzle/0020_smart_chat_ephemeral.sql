CREATE TABLE "message_views" (
	"message_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"opens" smallint DEFAULT 0 NOT NULL,
	"first_opened_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_opened_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_open_key" varchar(64),
	CONSTRAINT "message_views_message_id_user_id_pk" PRIMARY KEY("message_id","user_id"),
	CONSTRAINT "mv_opens_ck" CHECK ("message_views"."opens" >= 0)
);
--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "view_limit" smallint;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "view_seconds" smallint;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "expire_after_open_sec" integer;--> statement-breakpoint
ALTER TABLE "message_views" ADD CONSTRAINT "message_views_message_id_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "message_views" ADD CONSTRAINT "message_views_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;