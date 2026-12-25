ALTER TYPE "public"."message_kind" ADD VALUE IF NOT EXISTS 'poll';--> statement-breakpoint
CREATE TABLE "chat_poll_votes" (
	"message_id" uuid NOT NULL,
	"option" smallint NOT NULL,
	"user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chat_poll_votes_message_id_option_user_id_pk" PRIMARY KEY("message_id","option","user_id")
);
--> statement-breakpoint
CREATE TABLE "chat_polls" (
	"message_id" uuid PRIMARY KEY NOT NULL,
	"question" varchar(300) NOT NULL,
	"options" jsonb NOT NULL,
	"multiple" boolean DEFAULT false NOT NULL,
	"anonymous" boolean DEFAULT false NOT NULL,
	"closes_at" timestamp with time zone,
	"closed_at" timestamp with time zone,
	CONSTRAINT "chat_polls_options_ck" CHECK (jsonb_array_length("chat_polls"."options") BETWEEN 2 AND 12)
);
--> statement-breakpoint
CREATE TABLE "scheduled_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"conversation_id" uuid NOT NULL,
	"sender_id" uuid NOT NULL,
	"body" varchar(4000) NOT NULL,
	"reply_to_id" uuid,
	"send_at" timestamp with time zone NOT NULL,
	"status" varchar(12) DEFAULT 'pending' NOT NULL,
	"sent_message_id" uuid,
	"error" varchar(64),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "scheduled_status_ck" CHECK ("scheduled_messages"."status" IN ('pending','sending','sent','failed','cancelled'))
);
--> statement-breakpoint
ALTER TABLE "user_settings" ADD COLUMN "show_typing" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "user_settings" ADD COLUMN "presence_status" varchar(8) DEFAULT 'auto' NOT NULL;--> statement-breakpoint
ALTER TABLE "user_settings" ADD COLUMN "presence_text" varchar(80);--> statement-breakpoint
ALTER TABLE "user_settings" ADD COLUMN "presence_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "chat_poll_votes" ADD CONSTRAINT "chat_poll_votes_message_id_chat_polls_message_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."chat_polls"("message_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_poll_votes" ADD CONSTRAINT "chat_poll_votes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chat_polls" ADD CONSTRAINT "chat_polls_message_id_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scheduled_messages" ADD CONSTRAINT "scheduled_messages_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scheduled_messages" ADD CONSTRAINT "scheduled_messages_sender_id_users_id_fk" FOREIGN KEY ("sender_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "chat_poll_votes_user_idx" ON "chat_poll_votes" USING btree ("message_id","user_id");--> statement-breakpoint
CREATE INDEX "scheduled_due_idx" ON "scheduled_messages" USING btree ("send_at") WHERE status = 'pending';--> statement-breakpoint
CREATE INDEX "scheduled_conv_idx" ON "scheduled_messages" USING btree ("conversation_id","sender_id");