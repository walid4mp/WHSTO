ALTER TABLE "gifts" ADD COLUMN "anim_format" varchar(8) DEFAULT 'none' NOT NULL;--> statement-breakpoint
ALTER TABLE "gifts" ADD COLUMN "sound_url" text;--> statement-breakpoint
ALTER TABLE "gifts" ADD COLUMN "fullscreen" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "gifts" ADD COLUMN "duration_ms" integer;--> statement-breakpoint
ALTER TABLE "gifts" ADD COLUMN "source" varchar(24) DEFAULT 'whsto' NOT NULL;--> statement-breakpoint
ALTER TABLE "gifts" ADD COLUMN "license_note" text;--> statement-breakpoint
ALTER TABLE "gifts" ADD COLUMN "archived_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "gifts" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;