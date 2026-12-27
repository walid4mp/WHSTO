CREATE TABLE "moderation_actions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"report_id" uuid,
	"target_type" varchar(24),
	"target_id" uuid,
	"action" varchar(24) NOT NULL,
	"reason" varchar(32),
	"note" varchar(1000) DEFAULT '' NOT NULL,
	"until" timestamp with time zone,
	"by_id" uuid,
	"reversed_at" timestamp with time zone,
	"appeal_status" varchar(12) DEFAULT 'none' NOT NULL,
	"appeal_text" varchar(2000),
	"appealed_at" timestamp with time zone,
	"appeal_note" varchar(1000),
	"appeal_handled_by" uuid,
	"appeal_handled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "restricts" (
	"user_id" uuid NOT NULL,
	"restricted_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "restricts_user_id_restricted_id_pk" PRIMARY KEY("user_id","restricted_id")
);
--> statement-breakpoint
ALTER TABLE "comments" ADD COLUMN "restricted" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "mutes" ADD COLUMN "mute_posts" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "mutes" ADD COLUMN "mute_stories" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "not_interested" ADD COLUMN "kind" varchar(16) DEFAULT 'not_interested' NOT NULL;--> statement-breakpoint
ALTER TABLE "reports" ADD COLUMN "priority" smallint DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "reports" ADD COLUMN "owner_id" uuid;--> statement-breakpoint
ALTER TABLE "reports" ADD COLUMN "snapshot" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "user_settings" ADD COLUMN "comments_from" varchar(16) DEFAULT 'everyone' NOT NULL;--> statement-breakpoint
ALTER TABLE "user_settings" ADD COLUMN "mentions_from" varchar(16) DEFAULT 'everyone' NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "limited_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "limited_reason" varchar(500);--> statement-breakpoint
ALTER TABLE "moderation_actions" ADD CONSTRAINT "moderation_actions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "moderation_actions" ADD CONSTRAINT "moderation_actions_report_id_reports_id_fk" FOREIGN KEY ("report_id") REFERENCES "public"."reports"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "moderation_actions" ADD CONSTRAINT "moderation_actions_by_id_users_id_fk" FOREIGN KEY ("by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "moderation_actions" ADD CONSTRAINT "moderation_actions_appeal_handled_by_users_id_fk" FOREIGN KEY ("appeal_handled_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "restricts" ADD CONSTRAINT "restricts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "restricts" ADD CONSTRAINT "restricts_restricted_id_users_id_fk" FOREIGN KEY ("restricted_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "modact_user_idx" ON "moderation_actions" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "modact_appeal_idx" ON "moderation_actions" USING btree ("appeal_status","appealed_at");--> statement-breakpoint
CREATE INDEX "modact_target_idx" ON "moderation_actions" USING btree ("target_type","target_id");--> statement-breakpoint
CREATE INDEX "restricts_restricted_idx" ON "restricts" USING btree ("restricted_id");--> statement-breakpoint
ALTER TABLE "reports" ADD CONSTRAINT "reports_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;