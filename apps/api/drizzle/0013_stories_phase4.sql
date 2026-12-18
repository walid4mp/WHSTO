ALTER TYPE "public"."message_kind" ADD VALUE 'story_share';--> statement-breakpoint
ALTER TABLE "gift_transactions" ADD COLUMN "story_id" uuid;--> statement-breakpoint
ALTER TABLE "stories" ADD COLUMN "allow_share" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "stories" ADD COLUMN "hidden_from" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "stories" ADD COLUMN "duration_sec" smallint DEFAULT 5 NOT NULL;--> statement-breakpoint
ALTER TABLE "stories" ADD COLUMN "overlays" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "stories" ADD COLUMN "drawing" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "stories" ADD COLUMN "video_muted" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "stories" ADD COLUMN "trim_start" real;--> statement-breakpoint
ALTER TABLE "stories" ADD COLUMN "trim_end" real;--> statement-breakpoint
ALTER TABLE "story_highlights" ADD COLUMN "cover_media_id" uuid;--> statement-breakpoint
ALTER TABLE "story_highlights" ADD COLUMN "cover_story_id" uuid;--> statement-breakpoint
ALTER TABLE "story_highlights" ADD COLUMN "position" smallint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "gift_transactions" ADD CONSTRAINT "gift_transactions_story_id_stories_id_fk" FOREIGN KEY ("story_id") REFERENCES "public"."stories"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "story_highlights" ADD CONSTRAINT "story_highlights_cover_media_id_media_id_fk" FOREIGN KEY ("cover_media_id") REFERENCES "public"."media"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "story_highlights" ADD CONSTRAINT "story_highlights_cover_story_id_stories_id_fk" FOREIGN KEY ("cover_story_id") REFERENCES "public"."stories"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "highlights_user_idx" ON "story_highlights" USING btree ("user_id","position");