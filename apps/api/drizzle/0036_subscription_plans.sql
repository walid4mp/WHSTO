CREATE TABLE "subscription_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"subscription_id" uuid,
	"user_id" uuid NOT NULL,
	"plan_key" varchar(32) NOT NULL,
	"action" varchar(20) NOT NULL,
	"coins" integer DEFAULT 0 NOT NULL,
	"wallet_tx_id" uuid,
	"period_end" timestamp with time zone,
	"actor_id" uuid,
	"reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "subscription_plans" (
	"key" varchar(32) PRIMARY KEY NOT NULL,
	"name" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"description" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"color" varchar(9) DEFAULT '#7C3AED' NOT NULL,
	"icon" varchar(16) DEFAULT 'star' NOT NULL,
	"price_coins" integer,
	"period_days" integer DEFAULT 30 NOT NULL,
	"benefits" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"limits" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"renewal" varchar(8) DEFAULT 'auto' NOT NULL,
	"grace_days" integer DEFAULT 3 NOT NULL,
	"notify_days_before" integer DEFAULT 3 NOT NULL,
	"google_product_id" varchar(100),
	"active" boolean DEFAULT false NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "plan_price_ck" CHECK ("subscription_plans"."price_coins" IS NULL OR "subscription_plans"."price_coins" > 0),
	CONSTRAINT "plan_period_ck" CHECK ("subscription_plans"."period_days" BETWEEN 1 AND 366),
	CONSTRAINT "plan_renewal_ck" CHECK ("subscription_plans"."renewal" IN ('auto', 'manual')),
	CONSTRAINT "plan_grace_ck" CHECK ("subscription_plans"."grace_days" BETWEEN 0 AND 30)
);
--> statement-breakpoint
CREATE TABLE "user_subscriptions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"plan_key" varchar(32) NOT NULL,
	"provider" varchar(16) DEFAULT 'coins' NOT NULL,
	"provider_ref" varchar(255),
	"status" varchar(12) DEFAULT 'active' NOT NULL,
	"auto_renew" boolean DEFAULT true NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"current_period_end" timestamp with time zone NOT NULL,
	"last_charge_coins" integer DEFAULT 0 NOT NULL,
	"notified_at" timestamp with time zone,
	"ended_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "usub_status_ck" CHECK ("user_subscriptions"."status" IN ('active', 'grace', 'expired', 'canceled'))
);
--> statement-breakpoint
CREATE TABLE "wallet_disputes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"payment_id" uuid,
	"wallet_tx_id" uuid,
	"reason" varchar(24) NOT NULL,
	"details" varchar(2000) NOT NULL,
	"status" varchar(12) DEFAULT 'open' NOT NULL,
	"resolution" varchar(2000),
	"adjust_coins" integer,
	"adjust_tx_id" uuid,
	"resolved_by" uuid,
	"resolved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "wdisp_target_ck" CHECK ("wallet_disputes"."payment_id" IS NOT NULL OR "wallet_disputes"."wallet_tx_id" IS NOT NULL),
	CONSTRAINT "wdisp_status_ck" CHECK ("wallet_disputes"."status" IN ('open', 'reviewing', 'resolved', 'rejected'))
);
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "plan_key" varchar(32);--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "plan_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "subscription_events" ADD CONSTRAINT "subscription_events_subscription_id_user_subscriptions_id_fk" FOREIGN KEY ("subscription_id") REFERENCES "public"."user_subscriptions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscription_events" ADD CONSTRAINT "subscription_events_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscription_events" ADD CONSTRAINT "subscription_events_wallet_tx_id_wallet_transactions_id_fk" FOREIGN KEY ("wallet_tx_id") REFERENCES "public"."wallet_transactions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subscription_events" ADD CONSTRAINT "subscription_events_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_subscriptions" ADD CONSTRAINT "user_subscriptions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_subscriptions" ADD CONSTRAINT "user_subscriptions_plan_key_subscription_plans_key_fk" FOREIGN KEY ("plan_key") REFERENCES "public"."subscription_plans"("key") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wallet_disputes" ADD CONSTRAINT "wallet_disputes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wallet_disputes" ADD CONSTRAINT "wallet_disputes_payment_id_payments_id_fk" FOREIGN KEY ("payment_id") REFERENCES "public"."payments"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wallet_disputes" ADD CONSTRAINT "wallet_disputes_wallet_tx_id_wallet_transactions_id_fk" FOREIGN KEY ("wallet_tx_id") REFERENCES "public"."wallet_transactions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wallet_disputes" ADD CONSTRAINT "wallet_disputes_adjust_tx_id_wallet_transactions_id_fk" FOREIGN KEY ("adjust_tx_id") REFERENCES "public"."wallet_transactions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wallet_disputes" ADD CONSTRAINT "wallet_disputes_resolved_by_users_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "subev_user_idx" ON "subscription_events" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "subev_sub_idx" ON "subscription_events" USING btree ("subscription_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "usub_live_uq" ON "user_subscriptions" USING btree ("user_id") WHERE "user_subscriptions"."status" IN ('active', 'grace');--> statement-breakpoint
CREATE INDEX "usub_user_idx" ON "user_subscriptions" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "usub_due_idx" ON "user_subscriptions" USING btree ("status","current_period_end");--> statement-breakpoint
CREATE INDEX "wdisp_user_idx" ON "wallet_disputes" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "wdisp_status_idx" ON "wallet_disputes" USING btree ("status","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "wdisp_open_pay_uq" ON "wallet_disputes" USING btree ("payment_id") WHERE "wallet_disputes"."status" IN ('open', 'reviewing') AND "wallet_disputes"."payment_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "wdisp_open_tx_uq" ON "wallet_disputes" USING btree ("wallet_tx_id") WHERE "wallet_disputes"."status" IN ('open', 'reviewing') AND "wallet_disputes"."wallet_tx_id" IS NOT NULL;