ALTER TABLE "music_tracks" ALTER COLUMN "media_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "music_tracks" ADD COLUMN "src_path" varchar(200);--> statement-breakpoint
ALTER TABLE "music_tracks" ADD CONSTRAINT "music_tracks_src_path_unique" UNIQUE("src_path");