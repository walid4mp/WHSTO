CREATE TABLE "verification_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"action" varchar(12) NOT NULL,
	"type_key" varchar(32),
	"prev_type_key" varchar(32),
	"source" varchar(12) NOT NULL,
	"request_id" uuid,
	"reason" text,
	"expires_at" timestamp with time zone,
	"actor_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "verification_types" (
	"key" varchar(32) PRIMARY KEY NOT NULL,
	"name" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"description" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"requirements" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"color" varchar(9) DEFAULT '#3B82F6' NOT NULL,
	"icon" varchar(16) DEFAULT 'check' NOT NULL,
	"benefits" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"default_months" integer,
	"requestable" boolean DEFAULT true NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "users" ALTER COLUMN "verified_type" SET DATA TYPE varchar(32);--> statement-breakpoint
ALTER TABLE "verification_requests" ALTER COLUMN "category" SET DATA TYPE varchar(32);--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "verified_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "verification_log" ADD CONSTRAINT "verification_log_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "verification_log" ADD CONSTRAINT "verification_log_request_id_verification_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."verification_requests"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "verification_log" ADD CONSTRAINT "verification_log_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "vlog_user_idx" ON "verification_log" USING btree ("user_id","created_at");--> statement-breakpoint
INSERT INTO "verification_types" ("key","name","description","requirements","color","icon","benefits","default_months","requestable","active","sort_order") VALUES
('official','{"ar":"حساب رسمي","en":"Official account","fr":"Compte officiel"}','{"ar":"حساب رسمي لجهة حكومية أو هيئة معتمدة.","en":"Official account of a government body or recognised institution.","fr":"Compte officiel d''un organisme public ou d''une institution reconnue."}','{"ar":"وثيقة رسمية أو خطاب معتمد من الجهة.","en":"An official document or letter from the body.","fr":"Un document ou courrier officiel de l''organisme."}','#D4AF37','shield','{"avatarFrame":true,"animatedAvatar":true,"backgroundKinds":["gradient","light","tier"],"searchBoost":true}',NULL,true,true,10),
('public_figure','{"ar":"شخصية عامة","en":"Public figure","fr":"Personnalité publique"}','{"ar":"شخصية معروفة يُحتمل انتحال هويتها.","en":"A well-known person at risk of impersonation.","fr":"Une personne connue exposée à l''usurpation d''identité."}','{"ar":"هوية رسمية وروابط تغطية إعلامية مستقلة.","en":"Official ID and independent press coverage links.","fr":"Pièce d''identité et liens de presse indépendants."}','#3B82F6','star','{"avatarFrame":true,"backgroundKinds":["gradient","light"],"searchBoost":true}',NULL,true,true,20),
('creator','{"ar":"منشئ محتوى","en":"Content creator","fr":"Créateur de contenu"}','{"ar":"منشئ محتوى نشط وأصلي على WHSTO.","en":"An active, original creator on WHSTO.","fr":"Un créateur actif et original sur WHSTO."}','{"ar":"محتوى أصلي منتظم وهوية رسمية.","en":"Regular original content and official ID.","fr":"Contenu original régulier et pièce d''identité."}','#A855F7','flame','{"avatarFrame":true,"animatedAvatar":true,"backgroundKinds":["gradient","light","tier"],"searchBoost":true}',NULL,true,true,30),
('influencer','{"ar":"مؤثر","en":"Influencer","fr":"Influenceur"}','{"ar":"صاحب جمهور واسع وتأثير ملحوظ.","en":"An account with a large audience and notable influence.","fr":"Un compte avec une large audience et une influence notable."}','{"ar":"جمهور كبير موثّق وهوية رسمية.","en":"A documented large audience and official ID.","fr":"Une large audience attestée et une pièce d''identité."}','#EC4899','diamond','{"avatarFrame":true,"animatedAvatar":true,"backgroundKinds":["gradient","light"],"searchBoost":true}',NULL,true,true,40),
('business','{"ar":"مؤسسة أو علامة تجارية","en":"Business or brand","fr":"Entreprise ou marque"}','{"ar":"حساب علامة تجارية أو شركة.","en":"The account of a brand or company.","fr":"Le compte d''une marque ou entreprise."}','{"ar":"سجل تجاري أو وثيقة ضريبية.","en":"Business registration or tax document.","fr":"Registre de commerce ou document fiscal."}','#10B981','building','{"avatarFrame":true,"backgroundKinds":["gradient"],"searchBoost":true}',NULL,true,true,50),
('organization','{"ar":"منظمة","en":"Organization","fr":"Organisation"}','{"ar":"جمعية أو منظمة غير ربحية أو مؤسسة تعليمية.","en":"An association, non-profit or educational institution.","fr":"Une association, ONG ou institution éducative."}','{"ar":"وثيقة تسجيل المنظمة.","en":"The organisation''s registration document.","fr":"Le document d''enregistrement de l''organisation."}','#14B8A6','check','{"avatarFrame":true,"backgroundKinds":["gradient"],"searchBoost":true}',NULL,true,true,60),
('whsto_special','{"ar":"توثيق WHSTO المميز","en":"WHSTO Special","fr":"WHSTO Spécial"}','{"ar":"توثيق خاص تمنحه إدارة WHSTO فقط.","en":"A special verification granted only by WHSTO.","fr":"Une certification spéciale accordée uniquement par WHSTO."}','{"ar":"بقرار من الإدارة فقط.","en":"By WHSTO decision only.","fr":"Sur décision de WHSTO uniquement."}','#7C3AED','crown','{"avatarFrame":true,"animatedAvatar":true,"backgroundKinds":["gradient","light","seasonal","tier","video","animated_image"],"searchBoost":true}',NULL,false,true,70),
('other','{"ar":"أخرى","en":"Other","fr":"Autre"}','{"ar":"حساب جدير بالتوثيق لا يندرج تحت نوع آخر.","en":"A notable account that fits no other type.","fr":"Un compte notable hors des autres types."}','{"ar":"هوية رسمية وما يثبت الأهمية.","en":"Official ID and proof of notability.","fr":"Pièce d''identité et preuve de notoriété."}','#64748B','check','{"avatarFrame":false,"backgroundKinds":[]}',NULL,true,true,80)
ON CONFLICT ("key") DO NOTHING;
--> statement-breakpoint
INSERT INTO "verification_log" ("user_id","action","type_key","source","reason","created_at")
SELECT "id",'grant',"verified_type",'legacy','توثيق سابق لهذا النظام',COALESCE("verified_at", now()) FROM "users" WHERE "verified_type" IS NOT NULL;
--> statement-breakpoint
UPDATE "users" u SET "verified_until" = r."expires_at"
FROM (SELECT DISTINCT ON ("user_id") "user_id", "expires_at" FROM "verification_requests" WHERE "status" = 'approved' ORDER BY "user_id", "decided_at" DESC NULLS LAST) r
WHERE r."user_id" = u."id" AND u."verified_type" IS NOT NULL AND r."expires_at" IS NOT NULL;
