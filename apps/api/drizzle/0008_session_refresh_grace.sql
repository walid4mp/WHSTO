ALTER TABLE "sessions" ADD COLUMN "prev_refresh_token_hash" varchar(128);--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "rotated_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "sessions_prev_token_idx" ON "sessions" USING btree ("prev_refresh_token_hash");