CREATE TABLE "support_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"subject" varchar(140) NOT NULL,
	"body" text NOT NULL,
	"priority" boolean DEFAULT false NOT NULL,
	"status" varchar(16) DEFAULT 'open' NOT NULL,
	"emailed" boolean DEFAULT false NOT NULL,
	"reply" text,
	"replied_at" timestamp with time zone,
	"replied_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "live_streams" ADD COLUMN "pinned_comment" jsonb;--> statement-breakpoint
ALTER TABLE "posts" ADD COLUMN "link_url" varchar(500);--> statement-breakpoint
ALTER TABLE "posts" ADD COLUMN "link_label" varchar(40);--> statement-breakpoint
ALTER TABLE "verification_types" ADD COLUMN "price_coins" integer;--> statement-breakpoint
ALTER TABLE "support_requests" ADD CONSTRAINT "support_requests_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "support_requests" ADD CONSTRAINT "support_requests_replied_by_users_id_fk" FOREIGN KEY ("replied_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "support_user_idx" ON "support_requests" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "support_status_idx" ON "support_requests" USING btree ("status","created_at");--> statement-breakpoint
INSERT INTO "verification_types" ("key","name","description","requirements","color","icon","benefits","default_months","price_coins","requestable","active","sort_order") VALUES
('premium','{"ar":"موثّق WHSTO","en":"WHSTO Verified","fr":"WHSTO Vérifié"}','{"ar":"اشتراك شهري يمنحك الشارة ومزايا حصرية: انتشار أوسع، روابط في الفيديو، مزايا في البث، ودعم مباشر عبر البريد.","en":"A monthly plan with the badge and exclusive perks: wider reach, links on videos, live perks and direct email support.","fr":"Un abonnement mensuel avec le badge et des avantages exclusifs : plus de visibilité, liens sur les vidéos, avantages en direct et support par e-mail."}','{"ar":"بريد إلكتروني مؤكد وحساب عمره 7 أيام على الأقل. الشارة تُسحب عند انتحال الهوية أو مخالفة الشروط.","en":"A confirmed email and an account at least 7 days old. The badge is removed for impersonation or policy violations.","fr":"Un e-mail confirmé et un compte d''au moins 7 jours. Le badge est retiré en cas d''usurpation ou de violation des règles."}','#F5B301','diamond','{"avatarFrame":true,"animatedAvatar":true,"backgroundKinds":["gradient","light"],"searchBoost":true,"reachBoost":true,"videoLinks":true,"liveExclusive":true,"prioritySupport":true}',1,700,false,true,5)
ON CONFLICT ("key") DO NOTHING;
