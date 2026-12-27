-- يحذف الباقات والتذكيرات. يتوقف إن وُجد اشتراك مدفوع: لا يُمحى سجل مال
SELECT set_config('store.platform', 'on', true);
DO $$ BEGIN IF EXISTS (SELECT 1 FROM store.plan_requests WHERE status <> 'rejected') THEN RAISE EXCEPTION 'store: plan requests exist'; END IF; END $$;
DROP POLICY sys ON store.customers; DROP POLICY sys ON store.cart_items; DROP POLICY sys ON store.favorites; DROP FUNCTION store.ctx_system();
ALTER TABLE store.customers DROP COLUMN reminders, DROP COLUMN fav_alerts;
DROP TABLE store.nudges; DROP TABLE store.plan_requests; DROP FUNCTION store.guard_plan_request();
DROP POLICY sel ON store.products;
CREATE POLICY sel ON store.products FOR SELECT USING (CASE
  WHEN store.ctx_store() IS NOT NULL THEN store_id = store.ctx_store() WHEN store.ctx_platform() THEN true
  ELSE status = 'active' AND moderation = 'ok' AND EXISTS (SELECT 1 FROM store.stores s WHERE s.id = store_id AND s.status = 'active' AND s.moderation <> 'suspended') END);
DROP POLICY sel ON store.stores;
CREATE POLICY sel ON store.stores FOR SELECT USING (CASE
  WHEN store.ctx_store() IS NOT NULL THEN id = store.ctx_store() WHEN store.ctx_platform() THEN true
  ELSE (status = 'active' AND moderation <> 'suspended') OR EXISTS (SELECT 1 FROM store.members m WHERE m.store_id = stores.id AND m.user_id = store.ctx_user()) END);
DROP TRIGGER guard_plan ON store.stores; DROP FUNCTION store.guard_store_plan();
DROP INDEX store.stores_plan_idx;
ALTER TABLE store.stores DROP CONSTRAINT stores_plan_check, DROP COLUMN plan_id, DROP COLUMN plan_until, DROP COLUMN plan_locked;
DROP TABLE store.plans;
SELECT set_config('store.platform', '', true);
