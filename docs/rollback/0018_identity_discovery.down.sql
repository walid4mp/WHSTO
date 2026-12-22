-- استرجاع يدوي للترحيل 0018 (إضافي فقط: لا يحذف أي بيانات قديمة عند تطبيقه).
-- لا يُشغَّل تلقائياً. يحذف فقط ما أضافه 0018.
BEGIN;
DROP TABLE IF EXISTS contact_matches, contact_hashes, suggestion_dismissals, country_change_requests, avatar_assets, creator_applications;
ALTER TABLE creator_profiles DROP COLUMN IF EXISTS application_id, DROP COLUMN IF EXISTS decided_by, DROP COLUMN IF EXISTS decided_at;
ALTER TABLE user_settings DROP COLUMN IF EXISTS feed_scope, DROP COLUMN IF EXISTS suggest_notifications, DROP COLUMN IF EXISTS contacts_sync, DROP COLUMN IF EXISTS contacts_synced_at;
DROP INDEX IF EXISTS users_country_idx;
ALTER TABLE users DROP COLUMN IF EXISTS gender, DROP COLUMN IF EXISTS gender_changed_at, DROP COLUMN IF EXISTS country, DROP COLUMN IF EXISTS country_source, DROP COLUMN IF EXISTS avatar_asset_id;
DELETE FROM drizzle.__drizzle_migrations WHERE created_at = (SELECT max(created_at) FROM drizzle.__drizzle_migrations);
COMMIT;
