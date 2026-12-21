ALTER TABLE "conversation_members" ADD COLUMN "background" text;--> statement-breakpoint
ALTER TABLE "conversation_members" ADD COLUMN "tone" varchar(24);--> statement-breakpoint
ALTER TABLE "posts" ADD COLUMN "view_boost" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "stories" ADD COLUMN "view_boost" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "user_settings" ADD COLUMN "ringtone" varchar(24) DEFAULT 'whsto' NOT NULL;--> statement-breakpoint
ALTER TABLE "user_settings" ADD COLUMN "message_tone" varchar(24) DEFAULT 'pop' NOT NULL;--> statement-breakpoint
ALTER TABLE "user_settings" ADD COLUMN "vibrate" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "follower_boost" integer DEFAULT 0 NOT NULL;