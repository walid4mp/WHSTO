CREATE TABLE "voice_room_members" (
	"room_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"role" varchar(12) DEFAULT 'member' NOT NULL,
	"seat" smallint,
	"hand_raised_at" timestamp with time zone,
	"muted_by_mod" boolean DEFAULT false NOT NULL,
	"joined_at" timestamp with time zone,
	"left_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "voice_room_members_room_id_user_id_pk" PRIMARY KEY("room_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "voice_rooms" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"host_id" uuid NOT NULL,
	"title" varchar(120) NOT NULL,
	"topic" varchar(300),
	"is_private" boolean DEFAULT false NOT NULL,
	"status" varchar(12) DEFAULT 'open' NOT NULL,
	"seat_count" smallint DEFAULT 8 NOT NULL,
	"seat_mode" varchar(12) DEFAULT 'request' NOT NULL,
	"room_name" varchar(80) NOT NULL,
	"peak_listeners" integer DEFAULT 0 NOT NULL,
	"total_joins" integer DEFAULT 0 NOT NULL,
	"gift_coins" bigint DEFAULT 0 NOT NULL,
	"closed_reason" varchar(32),
	"closed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "game_sessions" ADD COLUMN "voice_room_id" uuid;--> statement-breakpoint
ALTER TABLE "gift_transactions" ADD COLUMN "voice_room_id" uuid;--> statement-breakpoint
ALTER TABLE "voice_room_members" ADD CONSTRAINT "voice_room_members_room_id_voice_rooms_id_fk" FOREIGN KEY ("room_id") REFERENCES "public"."voice_rooms"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voice_room_members" ADD CONSTRAINT "voice_room_members_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voice_rooms" ADD CONSTRAINT "voice_rooms_host_id_users_id_fk" FOREIGN KEY ("host_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "vroom_member_user_idx" ON "voice_room_members" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "vroom_seat_uq" ON "voice_room_members" USING btree ("room_id","seat");--> statement-breakpoint
CREATE INDEX "vroom_status_idx" ON "voice_rooms" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "vroom_host_idx" ON "voice_rooms" USING btree ("host_id");--> statement-breakpoint
ALTER TABLE "game_sessions" ADD CONSTRAINT "game_sessions_voice_room_id_voice_rooms_id_fk" FOREIGN KEY ("voice_room_id") REFERENCES "public"."voice_rooms"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gift_transactions" ADD CONSTRAINT "gift_transactions_voice_room_id_voice_rooms_id_fk" FOREIGN KEY ("voice_room_id") REFERENCES "public"."voice_rooms"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "gtx_vroom_idx" ON "gift_transactions" USING btree ("voice_room_id");