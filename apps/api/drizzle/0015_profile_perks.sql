CREATE TABLE "profile_perks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"perk" varchar(24) NOT NULL,
	"kinds" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"expires_at" timestamp with time zone,
	"note" varchar(300),
	"granted_by" uuid,
	"revoked_at" timestamp with time zone,
	"revoked_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "profile_view_log" (
	"user_id" uuid NOT NULL,
	"viewer_id" uuid NOT NULL,
	"day" date NOT NULL,
	CONSTRAINT "profile_view_log_user_id_viewer_id_day_pk" PRIMARY KEY("user_id","viewer_id","day")
);
--> statement-breakpoint
ALTER TABLE "media" ADD COLUMN "process_opts" jsonb;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "location" varchar(80);--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "avatar_anim_url" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "profile_bg" jsonb;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "show_profile_views" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "profile_views" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "profile_perks" ADD CONSTRAINT "profile_perks_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "profile_perks" ADD CONSTRAINT "profile_perks_granted_by_users_id_fk" FOREIGN KEY ("granted_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "profile_perks" ADD CONSTRAINT "profile_perks_revoked_by_users_id_fk" FOREIGN KEY ("revoked_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "profile_view_log" ADD CONSTRAINT "profile_view_log_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "profile_view_log" ADD CONSTRAINT "profile_view_log_viewer_id_users_id_fk" FOREIGN KEY ("viewer_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "profile_perks_user_idx" ON "profile_perks" USING btree ("user_id","perk");