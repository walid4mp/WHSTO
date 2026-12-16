ALTER TYPE "public"."message_kind" ADD VALUE 'post_share';--> statement-breakpoint
ALTER TABLE "posts" ADD COLUMN "pinned_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "posts_pinned_idx" ON "posts" USING btree ("author_id","pinned_at") WHERE "posts"."pinned_at" is not null;