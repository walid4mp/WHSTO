-- WHSTO STORE: الأساس. مخطط مستقل، ولا يعدّل أي جدول قائم في public (سجل الهجرات وحده جدول جديد: public.__store_migrations).
-- كل جدول محمي بـ FORCE ROW LEVEL SECURITY: بلا سياق لا يظهر إلا ما هو منشور للعموم.
CREATE SCHEMA IF NOT EXISTS store;

-- السياق يُضبط داخل المعاملة فقط (set_config(..., true)) فلا يتسرب بين الطلبات
CREATE FUNCTION store.ctx_user()  RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('store.user_id', true), '')::uuid $$;
CREATE FUNCTION store.ctx_store() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('store.store_id', true), '')::uuid $$;
CREATE FUNCTION store.ctx_platform() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT coalesce(current_setting('store.platform', true), '') = 'on' $$;
CREATE FUNCTION store.now_ms() RETURNS timestamptz LANGUAGE sql STABLE AS $$ SELECT date_trunc('milliseconds', now()) $$;

CREATE TABLE store.stores (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES public.users (id) ON DELETE RESTRICT,
  slug varchar(48) NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9][a-z0-9-]{1,46}[a-z0-9]$'),
  name varchar(80) NOT NULL,
  description jsonb NOT NULL DEFAULT '{}',
  country char(2) NOT NULL CHECK (country ~ '^[A-Z]{2}$'),
  currency char(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  default_locale varchar(8) NOT NULL DEFAULT 'ar',
  theme jsonb NOT NULL DEFAULT '{"template":"classic"}',
  logo_media_id uuid REFERENCES public.media (id) ON DELETE RESTRICT,
  cover_media_id uuid REFERENCES public.media (id) ON DELETE RESTRICT,
  contact_email varchar(254), contact_phone varchar(20),
  status varchar(12) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'paused', 'closed')),               -- قرار البائع
  moderation varchar(12) NOT NULL DEFAULT 'ok' CHECK (moderation IN ('ok', 'restricted', 'suspended')),                 -- قرار الإدارة
  moderation_reason varchar(500),
  marketplace_visible boolean NOT NULL DEFAULT false,                                                                  -- رغبة البائع
  marketplace_status varchar(12) NOT NULL DEFAULT 'none' CHECK (marketplace_status IN ('none', 'pending', 'approved', 'rejected')), -- موافقة الإدارة
  search_text text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT store.now_ms(),
  updated_at timestamptz NOT NULL DEFAULT store.now_ms()
);
CREATE INDEX stores_owner_idx ON store.stores (owner_id);
CREATE INDEX stores_list_idx ON store.stores (created_at DESC, id DESC);

-- الروابط السابقة تبقى محجوزة لمتجرها وتُحوَّل إلى الحالي
CREATE TABLE store.store_slugs (
  slug varchar(48) PRIMARY KEY, store_id uuid NOT NULL REFERENCES store.stores (id) ON DELETE CASCADE, created_at timestamptz NOT NULL DEFAULT store.now_ms()
);
CREATE INDEX store_slugs_store_idx ON store.store_slugs (store_id);

CREATE TABLE store.members (
  store_id uuid NOT NULL REFERENCES store.stores (id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE RESTRICT,
  role varchar(12) NOT NULL CHECK (role IN ('owner', 'manager', 'catalog', 'orders', 'analyst')),
  status varchar(12) NOT NULL DEFAULT 'invited' CHECK (status IN ('invited', 'active')),
  invited_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT store.now_ms(),
  PRIMARY KEY (store_id, user_id),
  CHECK (role <> 'owner' OR status = 'active')
);
CREATE UNIQUE INDEX members_one_owner_uq ON store.members (store_id) WHERE role = 'owner';
CREATE INDEX members_user_idx ON store.members (user_id);

CREATE TABLE store.categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), parent_id uuid REFERENCES store.categories (id) ON DELETE RESTRICT,
  slug varchar(48) NOT NULL UNIQUE, name jsonb NOT NULL, sort integer NOT NULL DEFAULT 0, active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT store.now_ms(), CHECK (parent_id <> id)
);

CREATE TABLE store.products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  store_id uuid NOT NULL REFERENCES store.stores (id) ON DELETE CASCADE,
  category_id uuid REFERENCES store.categories (id) ON DELETE RESTRICT,
  product_type varchar(12) NOT NULL DEFAULT 'physical' CHECK (product_type IN ('physical')),  -- الرقمية لاحقاً: توسيع هذا القيد
  status varchar(12) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'archived')),
  moderation varchar(12) NOT NULL DEFAULT 'ok' CHECK (moderation IN ('ok', 'removed')),
  moderation_reason varchar(500),
  title jsonb NOT NULL, description jsonb NOT NULL DEFAULT '{}', search_text text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT store.now_ms(),
  updated_at timestamptz NOT NULL DEFAULT store.now_ms(),
  UNIQUE (store_id, id)
);
CREATE INDEX products_store_idx ON store.products (store_id, created_at DESC, id DESC);
CREATE INDEX products_public_idx ON store.products (created_at DESC, id DESC) WHERE status = 'active' AND moderation = 'ok';
CREATE INDEX products_category_idx ON store.products (category_id) WHERE category_id IS NOT NULL;

-- المفاتيح المركبة تمنع ربط سجل متجر بسجل متجر آخر حتى لو أخطأ الكود
CREATE TABLE store.product_variants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), store_id uuid NOT NULL, product_id uuid NOT NULL,
  sku varchar(64), options jsonb NOT NULL DEFAULT '{}',
  price_minor bigint NOT NULL CHECK (price_minor >= 0), compare_at_minor bigint CHECK (compare_at_minor > price_minor),
  stock integer NOT NULL DEFAULT 0 CHECK (stock >= 0), track_stock boolean NOT NULL DEFAULT true,
  weight_g integer CHECK (weight_g >= 0), active boolean NOT NULL DEFAULT true, position integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT store.now_ms(),
  UNIQUE (store_id, id),
  FOREIGN KEY (store_id, product_id) REFERENCES store.products (store_id, id) ON DELETE CASCADE
);
CREATE INDEX variants_product_idx ON store.product_variants (store_id, product_id, position);
CREATE UNIQUE INDEX variants_sku_uq ON store.product_variants (store_id, sku) WHERE sku IS NOT NULL;
CREATE UNIQUE INDEX variants_options_uq ON store.product_variants (product_id, options) WHERE active;

CREATE TABLE store.product_media (
  store_id uuid NOT NULL, product_id uuid NOT NULL, media_id uuid NOT NULL REFERENCES public.media (id) ON DELETE RESTRICT, position smallint NOT NULL,
  PRIMARY KEY (product_id, media_id), FOREIGN KEY (store_id, product_id) REFERENCES store.products (store_id, id) ON DELETE CASCADE
);
CREATE INDEX product_media_media_idx ON store.product_media (media_id);

CREATE TABLE store.inventory_movements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), store_id uuid NOT NULL, variant_id uuid NOT NULL, delta integer NOT NULL CHECK (delta <> 0),
  reason varchar(12) NOT NULL CHECK (reason IN ('initial', 'restock', 'correction', 'damage', 'return')), note varchar(300),
  actor_id uuid REFERENCES public.users (id) ON DELETE SET NULL, created_at timestamptz NOT NULL DEFAULT store.now_ms(),
  FOREIGN KEY (store_id, variant_id) REFERENCES store.product_variants (store_id, id) ON DELETE CASCADE
);
CREATE INDEX movements_variant_idx ON store.inventory_movements (store_id, variant_id, created_at DESC, id DESC);

CREATE TABLE store.customers (
  user_id uuid PRIMARY KEY REFERENCES public.users (id) ON DELETE CASCADE, country char(2), currency char(3),
  marketing_opt_in boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL DEFAULT store.now_ms()
);
CREATE TABLE store.addresses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES store.customers (user_id) ON DELETE CASCADE,
  label varchar(40), recipient varchar(100) NOT NULL, phone varchar(20) NOT NULL, country char(2) NOT NULL, region varchar(100), city varchar(100) NOT NULL,
  postal_code varchar(20), line1 varchar(200) NOT NULL, line2 varchar(200), is_default boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL DEFAULT store.now_ms()
);
CREATE INDEX addresses_user_idx ON store.addresses (user_id);
CREATE UNIQUE INDEX addresses_default_uq ON store.addresses (user_id) WHERE is_default;

-- منفصلة عن إشعارات SOCIAL حتى لا تختلط في جرسها
CREATE TABLE store.notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  store_id uuid REFERENCES store.stores (id) ON DELETE CASCADE, type varchar(48) NOT NULL, data jsonb NOT NULL DEFAULT '{}',
  read_at timestamptz, created_at timestamptz NOT NULL DEFAULT store.now_ms()
);
CREATE INDEX notifications_user_idx ON store.notifications (user_id, created_at DESC, id DESC);

CREATE TABLE store.activity (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), store_id uuid NOT NULL REFERENCES store.stores (id) ON DELETE CASCADE,
  actor_id uuid REFERENCES public.users (id) ON DELETE SET NULL, action varchar(64) NOT NULL, target_id varchar(64), meta jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT store.now_ms()
);
CREATE INDEX activity_store_idx ON store.activity (store_id, created_at DESC, id DESC);

CREATE TABLE store.settings (
  key varchar(48) PRIMARY KEY, value jsonb NOT NULL, updated_by uuid REFERENCES public.users (id) ON DELETE SET NULL, updated_at timestamptz NOT NULL DEFAULT now()
);

-- ───── حراسة القواعد التي لا يجوز أن يتجاوزها خطأ في الكود ─────
CREATE FUNCTION store.guard_store() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
  IF NEW.id <> OLD.id OR NEW.owner_id <> OLD.owner_id THEN RAISE EXCEPTION 'store: owner is immutable'; END IF;
  IF NOT store.ctx_platform() THEN
    IF NEW.moderation IS DISTINCT FROM OLD.moderation OR NEW.moderation_reason IS DISTINCT FROM OLD.moderation_reason THEN RAISE EXCEPTION 'store: moderation is platform-only'; END IF;
    IF NEW.marketplace_status <> OLD.marketplace_status AND NEW.marketplace_status NOT IN ('none', 'pending') THEN RAISE EXCEPTION 'store: marketplace approval is platform-only'; END IF;
  END IF; RETURN NEW; END $$;
CREATE TRIGGER guard BEFORE UPDATE ON store.stores FOR EACH ROW EXECUTE FUNCTION store.guard_store();

CREATE FUNCTION store.guard_new_store() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
  IF NOT store.ctx_platform() AND (NEW.moderation <> 'ok' OR NEW.marketplace_status NOT IN ('none', 'pending')) THEN RAISE EXCEPTION 'store: approval is platform-only'; END IF; RETURN NEW; END $$;
CREATE TRIGGER guard_new BEFORE INSERT ON store.stores FOR EACH ROW EXECUTE FUNCTION store.guard_new_store();

CREATE FUNCTION store.guard_product() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
  IF NEW.store_id <> OLD.store_id THEN RAISE EXCEPTION 'store: product cannot change store'; END IF;
  IF NOT store.ctx_platform() AND (NEW.moderation, NEW.moderation_reason) IS DISTINCT FROM (OLD.moderation, OLD.moderation_reason) THEN RAISE EXCEPTION 'store: moderation is platform-only'; END IF;
  RETURN NEW; END $$;
CREATE TRIGGER guard BEFORE UPDATE ON store.products FOR EACH ROW EXECUTE FUNCTION store.guard_product();

-- عضو خارج سياق المتجر يستطيع فقط قبول دعوته أو المغادرة: لا يرقّي نفسه
CREATE FUNCTION store.guard_member() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.role = 'owner' AND EXISTS (SELECT 1 FROM store.stores WHERE id = OLD.store_id) THEN RAISE EXCEPTION 'store: owner cannot be removed'; END IF; RETURN OLD;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.role = 'owner' AND NEW.user_id IS DISTINCT FROM (SELECT owner_id FROM store.stores WHERE id = NEW.store_id) THEN RAISE EXCEPTION 'store: not the owner'; END IF;
    IF NEW.role <> 'owner' AND NEW.status <> 'invited' THEN RAISE EXCEPTION 'store: members must accept an invite'; END IF; RETURN NEW;
  END IF;
  IF (NEW.store_id, NEW.user_id) IS DISTINCT FROM (OLD.store_id, OLD.user_id) OR (NEW.role <> OLD.role AND 'owner' IN (NEW.role, OLD.role)) THEN RAISE EXCEPTION 'store: owner role is immutable'; END IF;
  IF store.ctx_store() IS NULL AND NEW.role <> OLD.role THEN RAISE EXCEPTION 'store: cannot change own role'; END IF;
  IF NEW.status <> OLD.status AND OLD.user_id IS DISTINCT FROM store.ctx_user() THEN RAISE EXCEPTION 'store: only the invitee can accept'; END IF;
  RETURN NEW; END $$;
CREATE TRIGGER guard BEFORE INSERT OR UPDATE OR DELETE ON store.members FOR EACH ROW EXECUTE FUNCTION store.guard_member();

-- المخزون يتغير فقط بحركة مسجلة
CREATE FUNCTION store.guard_stock() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
  IF (TG_OP = 'INSERT' AND NEW.stock <> 0) OR (TG_OP = 'UPDATE' AND NEW.stock <> OLD.stock AND pg_trigger_depth() < 2) THEN RAISE EXCEPTION 'store: stock changes only through movements'; END IF;
  RETURN NEW; END $$;
CREATE TRIGGER guard BEFORE INSERT OR UPDATE ON store.product_variants FOR EACH ROW EXECUTE FUNCTION store.guard_stock();
CREATE FUNCTION store.apply_movement() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
  UPDATE store.product_variants SET stock = stock + NEW.delta WHERE store_id = NEW.store_id AND id = NEW.variant_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'store: variant not visible'; END IF; RETURN NULL; END $$;
CREATE TRIGGER apply AFTER INSERT ON store.inventory_movements FOR EACH ROW EXECUTE FUNCTION store.apply_movement();
CREATE FUNCTION store.deny_change() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'store: % is append-only', TG_TABLE_NAME; END $$;
CREATE TRIGGER append_only BEFORE UPDATE OF store_id, variant_id, delta, reason, note, created_at ON store.inventory_movements FOR EACH ROW EXECUTE FUNCTION store.deny_change();
CREATE TRIGGER append_only BEFORE UPDATE OF store_id, action, target_id, meta, created_at ON store.activity FOR EACH ROW EXECUTE FUNCTION store.deny_change();

-- ───── العزل ─────
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['stores','store_slugs','members','categories','products','product_variants','product_media','inventory_movements','customers','addresses','notifications','activity','settings'] LOOP
    EXECUTE format('ALTER TABLE store.%I ENABLE ROW LEVEL SECURITY; ALTER TABLE store.%I FORCE ROW LEVEL SECURITY;', t, t);
  END LOOP; END $$;

-- داخل سياق متجر لا يظهر إلا ذلك المتجر، حتى المنشور من غيره
CREATE POLICY sel ON store.stores FOR SELECT USING (CASE
  WHEN store.ctx_store() IS NOT NULL THEN id = store.ctx_store() WHEN store.ctx_platform() THEN true
  ELSE (status = 'active' AND moderation <> 'suspended') OR EXISTS (SELECT 1 FROM store.members m WHERE m.store_id = stores.id AND m.user_id = store.ctx_user()) END);
CREATE POLICY ins ON store.stores FOR INSERT WITH CHECK (owner_id = store.ctx_user() AND id = store.ctx_store());
CREATE POLICY upd ON store.stores FOR UPDATE USING (id = store.ctx_store() OR store.ctx_platform());

CREATE POLICY sel ON store.store_slugs FOR SELECT USING (EXISTS (SELECT 1 FROM store.stores s WHERE s.id = store_id));
CREATE POLICY ins ON store.store_slugs FOR INSERT WITH CHECK (store_id = store.ctx_store());

CREATE POLICY sel ON store.members FOR SELECT USING (CASE
  WHEN store.ctx_store() IS NOT NULL THEN store_id = store.ctx_store() WHEN store.ctx_platform() THEN true ELSE user_id = store.ctx_user() END);
CREATE POLICY ins ON store.members FOR INSERT WITH CHECK (store_id = store.ctx_store());
CREATE POLICY upd ON store.members FOR UPDATE USING (store_id = store.ctx_store() OR (store.ctx_store() IS NULL AND user_id = store.ctx_user()));
CREATE POLICY del ON store.members FOR DELETE USING (store_id = store.ctx_store() OR (store.ctx_store() IS NULL AND user_id = store.ctx_user()));

CREATE POLICY sel ON store.products FOR SELECT USING (CASE
  WHEN store.ctx_store() IS NOT NULL THEN store_id = store.ctx_store() WHEN store.ctx_platform() THEN true
  ELSE status = 'active' AND moderation = 'ok' AND EXISTS (SELECT 1 FROM store.stores s WHERE s.id = store_id AND s.status = 'active' AND s.moderation <> 'suspended') END);
CREATE POLICY ins ON store.products FOR INSERT WITH CHECK (store_id = store.ctx_store());
CREATE POLICY upd ON store.products FOR UPDATE USING (store_id = store.ctx_store() OR store.ctx_platform());

CREATE POLICY sel ON store.product_variants FOR SELECT USING (CASE
  WHEN store.ctx_store() IS NOT NULL THEN store_id = store.ctx_store()
  ELSE EXISTS (SELECT 1 FROM store.products p WHERE p.id = product_id) AND (active OR store.ctx_platform()) END);
CREATE POLICY ins ON store.product_variants FOR INSERT WITH CHECK (store_id = store.ctx_store());
CREATE POLICY upd ON store.product_variants FOR UPDATE USING (store_id = store.ctx_store());

CREATE POLICY sel ON store.product_media FOR SELECT USING (CASE
  WHEN store.ctx_store() IS NOT NULL THEN store_id = store.ctx_store() ELSE EXISTS (SELECT 1 FROM store.products p WHERE p.id = product_id) END);
CREATE POLICY ins ON store.product_media FOR INSERT WITH CHECK (store_id = store.ctx_store());
CREATE POLICY del ON store.product_media FOR DELETE USING (store_id = store.ctx_store());

CREATE POLICY sel ON store.inventory_movements FOR SELECT USING (store_id = store.ctx_store());
CREATE POLICY ins ON store.inventory_movements FOR INSERT WITH CHECK (store_id = store.ctx_store());
CREATE POLICY sel ON store.activity FOR SELECT USING (store_id = store.ctx_store() OR store.ctx_platform());
CREATE POLICY ins ON store.activity FOR INSERT WITH CHECK (store_id = store.ctx_store() OR store.ctx_platform());

CREATE POLICY own ON store.customers USING (user_id = store.ctx_user()) WITH CHECK (user_id = store.ctx_user());
CREATE POLICY own ON store.addresses USING (user_id = store.ctx_user()) WITH CHECK (user_id = store.ctx_user());
CREATE POLICY own ON store.notifications USING (user_id = store.ctx_user()) WITH CHECK (user_id = store.ctx_user());
-- إشعار لشخص آخر: من داخل متجر أو من الإدارة فقط، ولا يستطيع المرسل قراءته
CREATE POLICY send ON store.notifications FOR INSERT WITH CHECK ((store_id = store.ctx_store()) OR store.ctx_platform());

CREATE POLICY sel ON store.categories FOR SELECT USING (true);
CREATE POLICY adm ON store.categories USING (store.ctx_platform()) WITH CHECK (store.ctx_platform());
CREATE POLICY sel ON store.settings FOR SELECT USING (true);
CREATE POLICY adm ON store.settings USING (store.ctx_platform()) WITH CHECK (store.ctx_platform());
