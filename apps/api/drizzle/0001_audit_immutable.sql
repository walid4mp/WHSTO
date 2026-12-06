-- سجل التدقيق غير قابل للتعديل: يمنع UPDATE و DELETE على مستوى قاعدة البيانات
CREATE OR REPLACE FUNCTION audit_logs_immutable() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is append-only';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER audit_logs_no_update BEFORE UPDATE OR DELETE ON audit_logs
FOR EACH ROW EXECUTE FUNCTION audit_logs_immutable();
--> statement-breakpoint
-- منع تعديل سجل المعاملات المالية
CREATE OR REPLACE FUNCTION wallet_tx_immutable() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'wallet_transactions is append-only';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER wallet_tx_no_update BEFORE UPDATE OR DELETE ON wallet_transactions
FOR EACH ROW EXECUTE FUNCTION wallet_tx_immutable();
--> statement-breakpoint
CREATE EXTENSION IF NOT EXISTS pg_trgm;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS users_search_trgm ON users USING gin ((lower(username) || ' ' || lower(display_name)) gin_trgm_ops);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS posts_body_trgm ON posts USING gin (lower(body) gin_trgm_ops);
