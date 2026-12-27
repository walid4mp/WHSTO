ALTER TABLE "profile_view_log" ADD COLUMN "seen_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "profile_view_log" ADD COLUMN "hidden" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "user_settings" ADD COLUMN "hide_signup_country" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "user_settings" ADD COLUMN "profile_visits" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "signup_country" varchar(2);--> statement-breakpoint
CREATE INDEX "profile_view_recent_idx" ON "profile_view_log" USING btree ("user_id","seen_at");--> statement-breakpoint
-- الزيارات المسجلة قبل هذه الميزة: وقتها بداية يومها، وتبقى ضمن العدد دون كشف أصحابها (لم يكن سجل الزوار معروضاً حين حدثت)
UPDATE "profile_view_log" SET "seen_at" = "day"::timestamptz, "hidden" = true;--> statement-breakpoint
-- بلد إنشاء الحساب ثابت: يُكتب مرة واحدة ولا يمكن تغييره بعد ذلك من أي مسار
CREATE OR REPLACE FUNCTION users_signup_country_lock() RETURNS trigger AS $$
BEGIN
  IF OLD.signup_country IS NOT NULL AND NEW.signup_country IS DISTINCT FROM OLD.signup_country THEN
    RAISE EXCEPTION 'signup_country is immutable';
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;--> statement-breakpoint
DROP TRIGGER IF EXISTS users_signup_country_lock ON "users";--> statement-breakpoint
CREATE TRIGGER users_signup_country_lock BEFORE UPDATE OF signup_country ON "users" FOR EACH ROW EXECUTE FUNCTION users_signup_country_lock();
