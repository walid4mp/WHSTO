ALTER TYPE "public"."message_kind" ADD VALUE 'location';--> statement-breakpoint
CREATE TABLE "live_locations" (
	"message_id" uuid PRIMARY KEY NOT NULL,
	"conversation_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"lat" double precision,
	"lng" double precision,
	"accuracy" real,
	"heading" real,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"stopped_at" timestamp with time zone,
	"dest_lat" double precision,
	"dest_lng" double precision,
	"dest_radius" integer,
	"dest_label" varchar(80),
	"at_dest" boolean,
	CONSTRAINT "ll_lat_ck" CHECK ("live_locations"."lat" IS NULL OR ("live_locations"."lat" BETWEEN -90 AND 90)),
	CONSTRAINT "ll_lng_ck" CHECK ("live_locations"."lng" IS NULL OR ("live_locations"."lng" BETWEEN -180 AND 180)),
	CONSTRAINT "ll_radius_ck" CHECK ("live_locations"."dest_radius" IS NULL OR ("live_locations"."dest_radius" BETWEEN 50 AND 5000))
);
--> statement-breakpoint
ALTER TABLE "live_locations" ADD CONSTRAINT "live_locations_message_id_messages_id_fk" FOREIGN KEY ("message_id") REFERENCES "public"."messages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "live_locations" ADD CONSTRAINT "live_locations_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "live_locations" ADD CONSTRAINT "live_locations_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ll_conv_active_idx" ON "live_locations" USING btree ("conversation_id") WHERE "live_locations"."stopped_at" IS NULL;--> statement-breakpoint
CREATE INDEX "ll_expires_idx" ON "live_locations" USING btree ("expires_at") WHERE "live_locations"."stopped_at" IS NULL;