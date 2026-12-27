CREATE TABLE "quiz_categories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slug" varchar(40) NOT NULL,
	"name" jsonb NOT NULL,
	"icon" varchar(16),
	"sort" integer DEFAULT 0 NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "quiz_categories_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "quiz_questions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"category_id" uuid NOT NULL,
	"type" varchar(12) DEFAULT 'mcq' NOT NULL,
	"difficulty" varchar(8) DEFAULT 'medium' NOT NULL,
	"question" jsonb NOT NULL,
	"answers" jsonb NOT NULL,
	"correct" smallint NOT NULL,
	"explanation" jsonb,
	"langs" varchar(12) DEFAULT 'ar' NOT NULL,
	"status" varchar(12) DEFAULT 'pending' NOT NULL,
	"source" varchar(12) DEFAULT 'admin' NOT NULL,
	"hash" varchar(64) NOT NULL,
	"seed_key" varchar(80),
	"created_by" uuid,
	"reviewed_by" uuid,
	"reviewed_at" timestamp with time zone,
	"review_note" varchar(300),
	"shown_count" integer DEFAULT 0 NOT NULL,
	"correct_count" integer DEFAULT 0 NOT NULL,
	"answered_count" integer DEFAULT 0 NOT NULL,
	"open_reports" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "quiz_questions_hash_unique" UNIQUE("hash"),
	CONSTRAINT "quiz_questions_seed_key_unique" UNIQUE("seed_key"),
	CONSTRAINT "quizq_type_chk" CHECK ("quiz_questions"."type" in ('mcq','tf','riddle')),
	CONSTRAINT "quizq_diff_chk" CHECK ("quiz_questions"."difficulty" in ('easy','medium','hard')),
	CONSTRAINT "quizq_status_chk" CHECK ("quiz_questions"."status" in ('pending','approved','rejected','archived'))
);
--> statement-breakpoint
CREATE TABLE "quiz_reports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"question_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"reason" varchar(20) NOT NULL,
	"note" varchar(300),
	"status" varchar(12) DEFAULT 'open' NOT NULL,
	"resolved_by" uuid,
	"resolved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "quiz_seen" (
	"user_id" uuid NOT NULL,
	"question_id" uuid NOT NULL,
	"seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "quiz_seen_user_id_question_id_pk" PRIMARY KEY("user_id","question_id")
);
--> statement-breakpoint
ALTER TABLE "quiz_questions" ADD CONSTRAINT "quiz_questions_category_id_quiz_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."quiz_categories"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quiz_questions" ADD CONSTRAINT "quiz_questions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quiz_questions" ADD CONSTRAINT "quiz_questions_reviewed_by_users_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quiz_reports" ADD CONSTRAINT "quiz_reports_question_id_quiz_questions_id_fk" FOREIGN KEY ("question_id") REFERENCES "public"."quiz_questions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quiz_reports" ADD CONSTRAINT "quiz_reports_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quiz_reports" ADD CONSTRAINT "quiz_reports_resolved_by_users_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quiz_seen" ADD CONSTRAINT "quiz_seen_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quiz_seen" ADD CONSTRAINT "quiz_seen_question_id_quiz_questions_id_fk" FOREIGN KEY ("question_id") REFERENCES "public"."quiz_questions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "quizq_pick_idx" ON "quiz_questions" USING btree ("status","category_id","difficulty");--> statement-breakpoint
CREATE INDEX "quizq_review_idx" ON "quiz_questions" USING btree ("status","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "quizrep_user_q_uq" ON "quiz_reports" USING btree ("question_id","user_id");--> statement-breakpoint
CREATE INDEX "quizrep_status_idx" ON "quiz_reports" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "quizseen_user_idx" ON "quiz_seen" USING btree ("user_id","seen_at");