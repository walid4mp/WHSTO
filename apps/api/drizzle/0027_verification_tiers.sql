CREATE TABLE "verification_subscriptions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"type_key" varchar(32) NOT NULL,
	"provider" varchar(16) DEFAULT 'stripe' NOT NULL,
	"provider_ref" varchar(255) NOT NULL,
	"customer_ref" varchar(255),
	"status" varchar(24) NOT NULL,
	"interval" varchar(8) DEFAULT 'month' NOT NULL,
	"amount_cents" integer DEFAULT 0 NOT NULL,
	"current_period_end" timestamp with time zone,
	"trial_end" timestamp with time zone,
	"cancel_at_period_end" boolean DEFAULT false NOT NULL,
	"last_event_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "push_tokens" ADD COLUMN "call_channel" varchar(24);--> statement-breakpoint
ALTER TABLE "verification_types" ADD COLUMN "price_cents" integer;--> statement-breakpoint
ALTER TABLE "verification_types" ADD COLUMN "trial_days" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "verification_subscriptions" ADD CONSTRAINT "verification_subscriptions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "vsub_ref_uq" ON "verification_subscriptions" USING btree ("provider","provider_ref");--> statement-breakpoint
CREATE INDEX "vsub_user_idx" ON "verification_subscriptions" USING btree ("user_id","created_at");--> statement-breakpoint
UPDATE "verification_types" SET "name"='{"ar":"توثيق عادي","en":"Verified","fr":"Vérifié"}', "description"='{"ar":"الشارة ورابط على الفيديو وأولوية في البحث وإطار للصورة.","en":"The badge, links on videos, search priority and an avatar frame.","fr":"Le badge, des liens sur les vidéos, la priorité dans la recherche et un cadre d''avatar."}', "color"='#3B82F6', "icon"='check', "benefits"='{"avatarFrame":true,"searchBoost":true,"videoLinks":true}', "price_coins"=NULL, "price_cents"=499, "trial_days"=7, "sort_order"=1 WHERE "key"='premium';--> statement-breakpoint
INSERT INTO "verification_types" ("key","name","description","requirements","color","icon","benefits","default_months","price_cents","trial_days","requestable","active","sort_order") VALUES
('pro','{"ar":"توثيق برو","en":"Verified Pro","fr":"Vérifié Pro"}','{"ar":"كل مزايا العادي مع انتشار أوسع ودعم بأولوية عبر البريد.","en":"Everything in Verified plus wider reach and priority email support.","fr":"Tout Vérifié, plus une portée élargie et le support prioritaire par e-mail."}','{}','#8B5CF6','star','{"avatarFrame":true,"searchBoost":true,"videoLinks":true,"reachBoost":true,"prioritySupport":true}',1,999,0,false,true,2),
('max','{"ar":"توثيق ماكس","en":"Verified Max","fr":"Vérifié Max"}','{"ar":"كل مزايا برو مع مزايا البث الحصرية وصورة شخصية متحركة.","en":"Everything in Pro plus exclusive live perks and an animated avatar.","fr":"Tout Pro, plus des avantages exclusifs en direct et un avatar animé."}','{}','#F5B301','crown','{"avatarFrame":true,"searchBoost":true,"videoLinks":true,"reachBoost":true,"prioritySupport":true,"liveExclusive":true,"animatedAvatar":true}',1,1999,0,false,true,3),
('ultra','{"ar":"توثيق ألترا","en":"Verified Ultra","fr":"Vérifié Ultra"}','{"ar":"كل المزايا مع خلفيات متدرجة وضوئية للملف الشخصي.","en":"Every perk plus gradient and light profile backgrounds.","fr":"Tous les avantages, plus des arrière-plans de profil dégradés et lumineux."}','{}','#EC4899','diamond','{"avatarFrame":true,"searchBoost":true,"videoLinks":true,"reachBoost":true,"prioritySupport":true,"liveExclusive":true,"animatedAvatar":true,"backgroundKinds":["gradient","light"]}',1,3999,0,false,true,4)
ON CONFLICT ("key") DO NOTHING;
