CREATE TABLE "game_bans" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"until" timestamp with time zone,
	"reason" text NOT NULL,
	"banned_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "game_moves" (
	"session_id" uuid NOT NULL,
	"seq" integer NOT NULL,
	"seat" smallint NOT NULL,
	"actor_id" uuid,
	"move" jsonb NOT NULL,
	"client_move_id" varchar(64),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "game_moves_session_id_seq_pk" PRIMARY KEY("session_id","seq")
);
--> statement-breakpoint
CREATE TABLE "game_room_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"room_id" uuid,
	"session_id" uuid,
	"actor_id" uuid,
	"type" varchar(40) NOT NULL,
	"data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "game_room_members" (
	"room_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"role" varchar(12) DEFAULT 'member' NOT NULL,
	"state" varchar(12) DEFAULT 'member' NOT NULL,
	"perms" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"chat_muted_until" timestamp with time zone,
	"mic" varchar(10) DEFAULT 'none' NOT NULL,
	"mic_muted" boolean DEFAULT false NOT NULL,
	"wins" integer DEFAULT 0 NOT NULL,
	"invited_by" uuid,
	"last_seen_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "game_room_members_room_id_user_id_pk" PRIMARY KEY("room_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "game_room_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"room_id" uuid NOT NULL,
	"user_id" uuid,
	"kind" varchar(10) DEFAULT 'text' NOT NULL,
	"body" text,
	"data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"reactions" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "game_room_queue" (
	"room_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"partner_id" uuid,
	"partner_accepted" boolean DEFAULT false NOT NULL,
	"pos" integer NOT NULL,
	"enqueued_at" timestamp with time zone DEFAULT now() NOT NULL,
	"notified_at" timestamp with time zone,
	CONSTRAINT "game_room_queue_room_id_user_id_pk" PRIMARY KEY("room_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "game_rooms" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" varchar(12) NOT NULL,
	"game_id" uuid NOT NULL,
	"owner_id" uuid NOT NULL,
	"title" varchar(80) NOT NULL,
	"is_public" boolean DEFAULT false NOT NULL,
	"status" varchar(10) DEFAULT 'open' NOT NULL,
	"settings" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"rtc_room" varchar(80) NOT NULL,
	"matches_played" integer DEFAULT 0 NOT NULL,
	"closed_reason" varchar(40),
	"closed_at" timestamp with time zone,
	"last_activity_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "game_stats" (
	"user_id" uuid NOT NULL,
	"game_id" uuid NOT NULL,
	"matches" integer DEFAULT 0 NOT NULL,
	"wins" integer DEFAULT 0 NOT NULL,
	"losses" integer DEFAULT 0 NOT NULL,
	"draws" integer DEFAULT 0 NOT NULL,
	"points" integer DEFAULT 0 NOT NULL,
	"streak" integer DEFAULT 0 NOT NULL,
	"loss_streak" integer DEFAULT 0 NOT NULL,
	"best_streak" integer DEFAULT 0 NOT NULL,
	"play_seconds" integer DEFAULT 0 NOT NULL,
	"rating" integer DEFAULT 1000 NOT NULL,
	"ai_matches" integer DEFAULT 0 NOT NULL,
	"ai_wins" integer DEFAULT 0 NOT NULL,
	"last_played_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "game_stats_user_id_game_id_pk" PRIMARY KEY("user_id","game_id")
);
--> statement-breakpoint
CREATE TABLE "matchmaking_tickets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"game_id" uuid NOT NULL,
	"mode" varchar(8) DEFAULT '1v1' NOT NULL,
	"partner_id" uuid,
	"rating" integer DEFAULT 1000 NOT NULL,
	"status" varchar(10) DEFAULT 'searching' NOT NULL,
	"session_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "game_players" ADD COLUMN "team" smallint;--> statement-breakpoint
ALTER TABLE "game_players" ADD COLUMN "controller_id" uuid;--> statement-breakpoint
ALTER TABLE "game_players" ADD COLUMN "ai_takeover" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "game_players" ADD COLUMN "disconnected_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "game_players" ADD COLUMN "absent_deadline" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "game_players" ADD COLUMN "result" varchar(6);--> statement-breakpoint
ALTER TABLE "game_sessions" ADD COLUMN "room_id" uuid;--> statement-breakpoint
ALTER TABLE "game_sessions" ADD COLUMN "mode" varchar(8) DEFAULT '1v1' NOT NULL;--> statement-breakpoint
ALTER TABLE "game_sessions" ADD COLUMN "kind" varchar(10) DEFAULT 'friend' NOT NULL;--> statement-breakpoint
ALTER TABLE "game_sessions" ADD COLUMN "ai_seats" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "game_sessions" ADD COLUMN "move_seq" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "game_sessions" ADD COLUMN "paused_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "game_sessions" ADD COLUMN "pause_reason" varchar(24);--> statement-breakpoint
ALTER TABLE "game_sessions" ADD COLUMN "rated" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "game_sessions" ADD COLUMN "stats_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "games" ADD COLUMN "settings" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "gift_transactions" ADD COLUMN "game_room_id" uuid;--> statement-breakpoint
ALTER TABLE "game_bans" ADD CONSTRAINT "game_bans_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_bans" ADD CONSTRAINT "game_bans_banned_by_users_id_fk" FOREIGN KEY ("banned_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_moves" ADD CONSTRAINT "game_moves_session_id_game_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."game_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_moves" ADD CONSTRAINT "game_moves_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_room_events" ADD CONSTRAINT "game_room_events_room_id_game_rooms_id_fk" FOREIGN KEY ("room_id") REFERENCES "public"."game_rooms"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_room_events" ADD CONSTRAINT "game_room_events_session_id_game_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."game_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_room_events" ADD CONSTRAINT "game_room_events_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_room_members" ADD CONSTRAINT "game_room_members_room_id_game_rooms_id_fk" FOREIGN KEY ("room_id") REFERENCES "public"."game_rooms"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_room_members" ADD CONSTRAINT "game_room_members_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_room_members" ADD CONSTRAINT "game_room_members_invited_by_users_id_fk" FOREIGN KEY ("invited_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_room_messages" ADD CONSTRAINT "game_room_messages_room_id_game_rooms_id_fk" FOREIGN KEY ("room_id") REFERENCES "public"."game_rooms"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_room_messages" ADD CONSTRAINT "game_room_messages_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_room_queue" ADD CONSTRAINT "game_room_queue_room_id_game_rooms_id_fk" FOREIGN KEY ("room_id") REFERENCES "public"."game_rooms"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_room_queue" ADD CONSTRAINT "game_room_queue_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_room_queue" ADD CONSTRAINT "game_room_queue_partner_id_users_id_fk" FOREIGN KEY ("partner_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_rooms" ADD CONSTRAINT "game_rooms_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_rooms" ADD CONSTRAINT "game_rooms_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_stats" ADD CONSTRAINT "game_stats_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_stats" ADD CONSTRAINT "game_stats_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "matchmaking_tickets" ADD CONSTRAINT "matchmaking_tickets_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "matchmaking_tickets" ADD CONSTRAINT "matchmaking_tickets_game_id_games_id_fk" FOREIGN KEY ("game_id") REFERENCES "public"."games"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "matchmaking_tickets" ADD CONSTRAINT "matchmaking_tickets_partner_id_users_id_fk" FOREIGN KEY ("partner_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "matchmaking_tickets" ADD CONSTRAINT "matchmaking_tickets_session_id_game_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."game_sessions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "gmove_client_uq" ON "game_moves" USING btree ("session_id","client_move_id") WHERE "game_moves"."client_move_id" is not null;--> statement-breakpoint
CREATE INDEX "groom_ev_room_idx" ON "game_room_events" USING btree ("room_id","created_at");--> statement-breakpoint
CREATE INDEX "groom_ev_session_idx" ON "game_room_events" USING btree ("session_id");--> statement-breakpoint
CREATE INDEX "groom_ev_type_idx" ON "game_room_events" USING btree ("type","created_at");--> statement-breakpoint
CREATE INDEX "groom_member_user_idx" ON "game_room_members" USING btree ("user_id","state");--> statement-breakpoint
CREATE INDEX "groom_msg_idx" ON "game_room_messages" USING btree ("room_id","created_at");--> statement-breakpoint
CREATE INDEX "groom_queue_idx" ON "game_room_queue" USING btree ("room_id","pos");--> statement-breakpoint
CREATE UNIQUE INDEX "groom_code_uq" ON "game_rooms" USING btree ("code");--> statement-breakpoint
CREATE INDEX "groom_list_idx" ON "game_rooms" USING btree ("status","is_public","last_activity_at");--> statement-breakpoint
CREATE INDEX "groom_owner_idx" ON "game_rooms" USING btree ("owner_id");--> statement-breakpoint
CREATE INDEX "gstats_rating_idx" ON "game_stats" USING btree ("game_id","rating");--> statement-breakpoint
CREATE INDEX "gstats_wins_idx" ON "game_stats" USING btree ("game_id","wins");--> statement-breakpoint
CREATE INDEX "mm_search_idx" ON "matchmaking_tickets" USING btree ("game_id","mode","status","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "mm_active_uq" ON "matchmaking_tickets" USING btree ("user_id") WHERE "matchmaking_tickets"."status" = 'searching';--> statement-breakpoint
ALTER TABLE "game_players" ADD CONSTRAINT "game_players_controller_id_users_id_fk" FOREIGN KEY ("controller_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "game_sessions" ADD CONSTRAINT "game_sessions_room_id_game_rooms_id_fk" FOREIGN KEY ("room_id") REFERENCES "public"."game_rooms"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gift_transactions" ADD CONSTRAINT "gift_transactions_game_room_id_game_rooms_id_fk" FOREIGN KEY ("game_room_id") REFERENCES "public"."game_rooms"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "gplayer_user_idx" ON "game_players" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "gsess_room_idx" ON "game_sessions" USING btree ("room_id","created_at");--> statement-breakpoint
CREATE INDEX "gsess_status_idx" ON "game_sessions" USING btree ("status","created_at");--> statement-breakpoint
UPDATE "game_sessions" SET "kind" = 'voice' WHERE "voice_room_id" IS NOT NULL;--> statement-breakpoint
UPDATE "game_sessions" s SET "kind" = 'solo', "mode" = 'ffa' FROM "games" g WHERE g."id" = s."game_id" AND g."max_players" = 1;