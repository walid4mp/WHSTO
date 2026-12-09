ALTER TABLE "posts" ADD COLUMN "client_key" varchar(64);--> statement-breakpoint
ALTER TABLE "stories" ADD COLUMN "client_key" varchar(64);--> statement-breakpoint
CREATE UNIQUE INDEX "posts_client_key_uq" ON "posts" USING btree ("author_id","client_key") WHERE "posts"."client_key" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "stories_client_key_uq" ON "stories" USING btree ("author_id","client_key") WHERE "stories"."client_key" is not null;