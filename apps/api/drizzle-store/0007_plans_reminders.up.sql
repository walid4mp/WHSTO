-- اشتراكات البائعين، والتذكيرات. إضافة فقط: لا يُفرض شيء على أي متجر حتى تشغّل الإدارة الاشتراكات من الإعدادات
CREATE TABLE store.plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name jsonb NOT NULL, trial boolean NOT NULL DEFAULT false, days smallint NOT NULL DEFAULT 30 CHECK (days BETWEEN 1 AND 366),
  price_minor bigint CHECK (price_minor > 0), currency char(3) NOT NULL DEFAULT 'DZD' CHECK (currency ~ '^[A-Z]{3}$'),
  max_products integer NOT NULL CHECK (max_products BETWEEN 1 AND 1000000), max_members smallint NOT NULL CHECK (max_members BETWEEN 1 AND 50),
  coupons boolean NOT NULL DEFAULT false, online_pay boolean NOT NULL DEFAULT false, carriers boolean NOT NULL DEFAULT false, stats boolean NOT NULL DEFAULT false,
  active boolean NOT NULL DEFAULT true, sort smallint NOT NULL DEFAULT 0, updated_at timestamptz NOT NULL DEFAULT store.now_ms(), CHECK (NOT trial OR (price_minor IS NULL AND active))
);
CREATE UNIQUE INDEX plans_trial_uq ON store.plans (trial) WHERE trial;
-- بلا سعر: لا تُباع الباقة حتى تكتبه الإدارة
INSERT INTO store.plans (name, trial, max_products, max_members, coupons, online_pay, carriers, stats, sort) VALUES
  ('{"ar":"تجربة مجانية","en":"Free trial","fr":"Essai gratuit"}', true, 10, 1, false, false, false, false, 0),
  ('{"ar":"الأساسية","en":"Basic","fr":"Essentiel"}', false, 100, 3, true, false, true, false, 1),
  ('{"ar":"الاحترافية","en":"Pro","fr":"Pro"}', false, 1000, 20, true, true, true, true, 2);

-- plan_locked: انتهت مدته، فيختفي عن الزبائن ويبقى للبائع كاملاً حتى يشترك
ALTER TABLE store.stores ADD COLUMN plan_id uuid REFERENCES store.plans (id), ADD COLUMN plan_until timestamptz, ADD COLUMN plan_locked boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT stores_plan_check CHECK ((plan_id IS NULL) = (plan_until IS NULL));
CREATE INDEX stores_plan_idx ON store.stores (plan_until) WHERE plan_until IS NOT NULL;
CREATE FUNCTION store.guard_store_plan() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
  IF store.ctx_platform() THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.plan_id IS NOT NULL OR NEW.plan_locked THEN RAISE EXCEPTION 'store: plan is platform-only'; END IF;
  ELSIF (NEW.plan_id, NEW.plan_until, NEW.plan_locked) IS DISTINCT FROM (OLD.plan_id, OLD.plan_until, OLD.plan_locked) THEN RAISE EXCEPTION 'store: plan is platform-only'; END IF;
  RETURN NEW; END $$;
CREATE TRIGGER guard_plan BEFORE INSERT OR UPDATE ON store.stores FOR EACH ROW EXECUTE FUNCTION store.guard_store_plan();
DROP POLICY sel ON store.stores;
CREATE POLICY sel ON store.stores FOR SELECT USING (CASE
  WHEN store.ctx_store() IS NOT NULL THEN id = store.ctx_store() WHEN store.ctx_platform() THEN true
  ELSE (status = 'active' AND moderation <> 'suspended' AND NOT plan_locked) OR EXISTS (SELECT 1 FROM store.members m WHERE m.store_id = stores.id AND m.user_id = store.ctx_user()) END);
DROP POLICY sel ON store.products;
CREATE POLICY sel ON store.products FOR SELECT USING (CASE
  WHEN store.ctx_store() IS NOT NULL THEN store_id = store.ctx_store() WHEN store.ctx_platform() THEN true
  ELSE status = 'active' AND moderation = 'ok' AND EXISTS (SELECT 1 FROM store.stores s WHERE s.id = store_id AND s.status = 'active' AND s.moderation <> 'suspended' AND NOT s.plan_locked) END);

-- طلب اشتراك: البائع يحوّل المبلغ خارج WHSTO ويكتب رقم التحويل، والإدارة تقبل بعد أن ترى المال في حسابها
CREATE TABLE store.plan_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), store_id uuid NOT NULL REFERENCES store.stores (id) ON DELETE CASCADE, plan_id uuid NOT NULL REFERENCES store.plans (id),
  months smallint NOT NULL CHECK (months IN (1, 3, 12)), amount_minor bigint NOT NULL CHECK (amount_minor > 0), currency char(3) NOT NULL, reference varchar(80) NOT NULL CHECK (length(reference) >= 3),
  status varchar(8) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')), reply varchar(500), created_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT store.now_ms(), decided_at timestamptz, CHECK ((status = 'pending') = (decided_at IS NULL))
);
CREATE UNIQUE INDEX plan_requests_pending_uq ON store.plan_requests (store_id) WHERE status = 'pending';
CREATE INDEX plan_requests_store_idx ON store.plan_requests (store_id, created_at DESC, id DESC);
CREATE INDEX plan_requests_list_idx ON store.plan_requests (created_at DESC, id DESC);
CREATE FUNCTION store.guard_plan_request() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
  IF OLD.status <> 'pending' AND NEW.status IS DISTINCT FROM OLD.status THEN RAISE EXCEPTION 'store: request already decided'; END IF;
  IF (NEW.id, NEW.store_id, NEW.plan_id, NEW.months, NEW.amount_minor, NEW.currency, NEW.reference, NEW.created_at) IS DISTINCT FROM (OLD.id, OLD.store_id, OLD.plan_id, OLD.months, OLD.amount_minor, OLD.currency, OLD.reference, OLD.created_at) THEN RAISE EXCEPTION 'store: request terms are immutable'; END IF;
  RETURN NEW; END $$;
CREATE TRIGGER guard BEFORE UPDATE ON store.plan_requests FOR EACH ROW EXECUTE FUNCTION store.guard_plan_request();

-- ما أُرسل من تذكيرات، فلا يتكرر
CREATE TABLE store.nudges (key varchar(120) PRIMARY KEY, created_at timestamptz NOT NULL DEFAULT store.now_ms());
ALTER TABLE store.customers ADD COLUMN reminders boolean NOT NULL DEFAULT true, ADD COLUMN fav_alerts boolean NOT NULL DEFAULT true;

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['plans', 'plan_requests', 'nudges'] LOOP EXECUTE format('ALTER TABLE store.%I ENABLE ROW LEVEL SECURITY; ALTER TABLE store.%I FORCE ROW LEVEL SECURITY;', t, t); END LOOP; END $$;
CREATE POLICY sel ON store.plans FOR SELECT USING (true);
CREATE POLICY adm ON store.plans USING (store.ctx_platform()) WITH CHECK (store.ctx_platform());
CREATE POLICY sel ON store.plan_requests FOR SELECT USING (store_id = store.ctx_store() OR (store.ctx_store() IS NULL AND store.ctx_platform()));
CREATE POLICY ins ON store.plan_requests FOR INSERT WITH CHECK (store_id = store.ctx_store() AND status = 'pending');
CREATE POLICY upd ON store.plan_requests FOR UPDATE USING (store.ctx_platform());
CREATE POLICY sys ON store.nudges USING (store.ctx_platform()) WITH CHECK (store.ctx_platform());
-- قراءة للمهام الدورية وحدها: من يُذكَّر بسلته أو بمنتج في مفضلته. سياق الإدارة لا يراها
CREATE FUNCTION store.ctx_system() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT coalesce(current_setting('store.system', true), '') = 'on' $$;
CREATE POLICY sys ON store.customers FOR SELECT USING (store.ctx_system());
CREATE POLICY sys ON store.cart_items FOR SELECT USING (store.ctx_system());
CREATE POLICY sys ON store.favorites FOR SELECT USING (store.ctx_system());
