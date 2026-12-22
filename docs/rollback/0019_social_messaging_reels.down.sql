-- استرجاع 0019 (إضافات فقط): يحذف الجداول والأعمدة الجديدة دون لمس البيانات السابقة.
-- قبل التنفيذ: خذ نسخة من username_changes و music_tracks و post_drafts إن أردت الاحتفاظ بها.
BEGIN;
DROP TABLE IF EXISTS "comment_mentions";
DROP TABLE IF EXISTS "post_interactions";
DROP TABLE IF EXISTS "post_drafts";
DROP TABLE IF EXISTS "music_tracks";
DROP TABLE IF EXISTS "username_changes";
ALTER TABLE "calls" DROP COLUMN IF EXISTS "end_reason";
ALTER TABLE "conversation_members" DROP COLUMN IF EXISTS "last_delivered_at";
ALTER TABLE "posts" DROP COLUMN IF EXISTS "pinned_comment_id";
ALTER TABLE "posts" DROP COLUMN IF EXISTS "edit";
ALTER TABLE "posts" DROP COLUMN IF EXISTS "music_track_id";
ALTER TABLE "users" DROP COLUMN IF EXISTS "username_changed_at";
ALTER TABLE "post_mentions" DROP COLUMN IF EXISTS "handle";
-- ملاحظة: القيمة profile_share في النوع message_kind لا تُحذف (Postgres لا يدعم حذف قيمة من enum)، وبقاؤها لا يضر.
DELETE FROM drizzle.__drizzle_migrations WHERE hash = (SELECT hash FROM drizzle.__drizzle_migrations ORDER BY created_at DESC LIMIT 1);
COMMIT;
