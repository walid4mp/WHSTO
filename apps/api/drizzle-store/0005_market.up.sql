-- WHSTO STORE: التصنيفات الأولى، والتقييمات، والشراء بلا حساب، وعدد المبيعات، وأجهزة إشعارات الهاتف. لا يغيّر أي طلب قائم.
SELECT set_config('store.platform', 'on', true);

-- ───── التصنيفات: مجموعة البداية. تعدّلها الإدارة أو تخفيها من لوحتها ─────
INSERT INTO store.categories (slug, name, sort) VALUES
  ('women',       '{"ar":"ملابس نسائية","en":"Women","fr":"Femme"}', 10),
  ('men',         '{"ar":"ملابس رجالية","en":"Men","fr":"Homme"}', 20),
  ('kids',        '{"ar":"الأطفال والرضّع","en":"Kids and baby","fr":"Enfants et bébés"}', 30),
  ('shoes-bags',  '{"ar":"أحذية وحقائب","en":"Shoes and bags","fr":"Chaussures et sacs"}', 40),
  ('beauty',      '{"ar":"الجمال والعناية","en":"Beauty and care","fr":"Beauté et soins"}', 50),
  ('jewelry',     '{"ar":"ساعات ومجوهرات","en":"Watches and jewellery","fr":"Montres et bijoux"}', 60),
  ('phones',      '{"ar":"هواتف وملحقاتها","en":"Phones and accessories","fr":"Téléphones et accessoires"}', 70),
  ('electronics', '{"ar":"إلكترونيات وحواسيب","en":"Electronics and computers","fr":"Électronique et informatique"}', 80),
  ('appliances',  '{"ar":"أجهزة منزلية","en":"Home appliances","fr":"Électroménager"}', 90),
  ('kitchen',     '{"ar":"المطبخ","en":"Kitchen","fr":"Cuisine"}', 100),
  ('home',        '{"ar":"أثاث وديكور","en":"Furniture and decor","fr":"Meubles et déco"}', 110),
  ('sports',      '{"ar":"رياضة وتخييم","en":"Sports and outdoors","fr":"Sport et plein air"}', 120),
  ('auto-tools',  '{"ar":"سيارات وأدوات","en":"Car parts and tools","fr":"Auto et bricolage"}', 130),
  ('books',       '{"ar":"كتب وقرطاسية","en":"Books and stationery","fr":"Livres et papeterie"}', 140),
  ('crafts',      '{"ar":"صناعة تقليدية","en":"Handicrafts","fr":"Artisanat"}', 150),
  ('food',        '{"ar":"مواد غذائية","en":"Food","fr":"Alimentation"}', 160)
ON CONFLICT (slug) DO NOTHING;

-- ───── عدد المبيعات والتقييم على المنتج والمتجر ─────
-- sold: ما وصل إلى الزبائن فعلاً. rating_sum/rating_count: التقييمات الظاهرة وحدها، يحسبها الخادم عند كل تغيير
ALTER TABLE store.products ADD COLUMN sold integer NOT NULL DEFAULT 0 CHECK (sold >= 0),
  ADD COLUMN rating_sum integer NOT NULL DEFAULT 0, ADD COLUMN rating_count integer NOT NULL DEFAULT 0, ADD CONSTRAINT products_rating_check CHECK (rating_sum BETWEEN rating_count AND rating_count * 5);
ALTER TABLE store.stores ADD COLUMN rating_sum integer NOT NULL DEFAULT 0, ADD COLUMN rating_count integer NOT NULL DEFAULT 0, ADD CONSTRAINT stores_rating_check CHECK (rating_sum BETWEEN rating_count AND rating_count * 5);
UPDATE store.products p SET sold = x.n FROM (SELECT i.product_id, sum(i.qty)::int n FROM store.order_items i JOIN store.orders o ON o.id = i.order_id WHERE o.status = 'delivered' GROUP BY 1) x WHERE x.product_id = p.id;

-- ───── التقييمات: product_id فارغ = تقييم المتجر نفسه ─────
CREATE TABLE store.reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), store_id uuid NOT NULL REFERENCES store.stores (id) ON DELETE CASCADE, product_id uuid, order_id uuid NOT NULL,
  user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE, rating smallint NOT NULL CHECK (rating BETWEEN 1 AND 5), body varchar(1000),
  reply varchar(1000), replied_at timestamptz, hidden boolean NOT NULL DEFAULT false, hidden_reason varchar(500),
  created_at timestamptz NOT NULL DEFAULT store.now_ms(), updated_at timestamptz NOT NULL DEFAULT store.now_ms(),
  FOREIGN KEY (store_id, product_id) REFERENCES store.products (store_id, id) ON DELETE CASCADE, FOREIGN KEY (store_id, order_id) REFERENCES store.orders (store_id, id) ON DELETE CASCADE,
  CHECK ((reply IS NULL) = (replied_at IS NULL)), CHECK (hidden = (hidden_reason IS NOT NULL))
);
-- رأي واحد لكل مشترٍ في المنتج، وآخر في المتجر، ويستطيع تعديله
CREATE UNIQUE INDEX reviews_product_uq ON store.reviews (user_id, product_id) WHERE product_id IS NOT NULL;
CREATE UNIQUE INDEX reviews_store_uq ON store.reviews (user_id, store_id) WHERE product_id IS NULL;
CREATE INDEX reviews_product_idx ON store.reviews (store_id, product_id, created_at DESC, id DESC);
CREATE INDEX reviews_order_idx ON store.reviews (store_id, order_id);
CREATE INDEX reviews_list_idx ON store.reviews (created_at DESC, id DESC);

-- الزبون يكتب رأيه، والبائع رده، والإدارة وحدها تخفي
CREATE FUNCTION store.guard_review() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
  IF (NEW.id, NEW.store_id, NEW.product_id, NEW.order_id, NEW.user_id, NEW.created_at) IS DISTINCT FROM (OLD.id, OLD.store_id, OLD.product_id, OLD.order_id, OLD.user_id, OLD.created_at) THEN RAISE EXCEPTION 'store: review target is immutable'; END IF;
  IF (NEW.rating, NEW.body) IS DISTINCT FROM (OLD.rating, OLD.body) AND (store.ctx_store() IS NOT NULL OR store.ctx_platform() OR OLD.user_id IS DISTINCT FROM store.ctx_user()) THEN RAISE EXCEPTION 'store: only the buyer edits a review'; END IF;
  IF (NEW.reply, NEW.replied_at) IS DISTINCT FROM (OLD.reply, OLD.replied_at) AND store.ctx_store() IS NULL THEN RAISE EXCEPTION 'store: only the seller replies'; END IF;
  IF (NEW.hidden, NEW.hidden_reason) IS DISTINCT FROM (OLD.hidden, OLD.hidden_reason) AND NOT store.ctx_platform() THEN RAISE EXCEPTION 'store: moderation is platform-only'; END IF;
  RETURN NEW; END $$;
CREATE TRIGGER guard BEFORE UPDATE ON store.reviews FOR EACH ROW EXECUTE FUNCTION store.guard_review();

-- ───── الشراء بلا حساب ─────
-- guest_key: بصمة مفتاح سري يبقى على جهاز الزبون. من يملك المفتاح يرى طلبه، والبائع لا يراه
CREATE FUNCTION store.ctx_guest() RETURNS text LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('store.guest_key', true), '') $$;
ALTER TABLE store.orders ALTER COLUMN user_id DROP NOT NULL, ADD COLUMN guest_key char(64), ADD CONSTRAINT orders_customer_check CHECK ((user_id IS NULL) = (guest_key IS NOT NULL)), ADD CONSTRAINT orders_guest_uq UNIQUE (guest_key, store_id);
CREATE INDEX orders_guest_phone_idx ON store.orders ((address ->> 'phone'), created_at) WHERE guest_key IS NOT NULL;
DROP POLICY sel ON store.orders; DROP POLICY ins ON store.orders; DROP POLICY upd ON store.orders;
CREATE POLICY sel ON store.orders FOR SELECT USING (CASE WHEN store.ctx_store() IS NOT NULL THEN store_id = store.ctx_store() WHEN store.ctx_platform() THEN true ELSE user_id = store.ctx_user() OR guest_key = store.ctx_guest() END);
CREATE POLICY ins ON store.orders FOR INSERT WITH CHECK (store_id = store.ctx_store() AND (user_id = store.ctx_user() OR (user_id IS NULL AND guest_key = store.ctx_guest() AND payment_method = 'cod')));
CREATE POLICY upd ON store.orders FOR UPDATE USING (store_id = store.ctx_store() OR (store.ctx_store() IS NULL AND (user_id = store.ctx_user() OR guest_key = store.ctx_guest())));

-- كما كان، ويُضاف: طلب بلا حساب ينتقل مرة واحدة إلى حساب من يملك مفتاحه
CREATE OR REPLACE FUNCTION store.guard_order() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
  IF (NEW.id, NEW.number, NEW.checkout_id, NEW.store_id, NEW.store_name, NEW.currency, NEW.subtotal_minor, NEW.shipping_minor, NEW.payment_method, NEW.shipping, NEW.created_at)
     IS DISTINCT FROM (OLD.id, OLD.number, OLD.checkout_id, OLD.store_id, OLD.store_name, OLD.currency, OLD.subtotal_minor, OLD.shipping_minor, OLD.payment_method, OLD.shipping, OLD.created_at)
  THEN RAISE EXCEPTION 'store: order terms are immutable'; END IF;
  IF (NEW.user_id, NEW.guest_key) IS DISTINCT FROM (OLD.user_id, OLD.guest_key)
     AND NOT coalesce(OLD.user_id IS NULL AND OLD.guest_key = store.ctx_guest() AND NEW.user_id = store.ctx_user() AND NEW.guest_key IS NULL AND store.ctx_store() IS NULL, false) THEN RAISE EXCEPTION 'store: order customer is immutable'; END IF;
  IF (NEW.address <> OLD.address AND NEW.address <> '{}') OR (NEW.note IS DISTINCT FROM OLD.note AND NEW.note IS NOT NULL) THEN RAISE EXCEPTION 'store: order address is immutable'; END IF;
  IF store.ctx_store() IS NULL AND (NEW.status, NEW.payment_status, NEW.tracking) IS DISTINCT FROM (OLD.status, OLD.payment_status, OLD.tracking) THEN RAISE EXCEPTION 'store: order changes need a store context'; END IF;
  IF NEW.status <> OLD.status AND (OLD.status, NEW.status) NOT IN (('placed', 'confirmed'), ('placed', 'cancelled'), ('confirmed', 'shipped'), ('confirmed', 'delivered'), ('confirmed', 'cancelled'), ('shipped', 'delivered'), ('shipped', 'returned'), ('delivered', 'returned'))
  THEN RAISE EXCEPTION 'store: illegal order transition'; END IF;
  IF NEW.status NOT IN (OLD.status, 'cancelled') AND NEW.payment_method = 'online' AND OLD.payment_status = 'unpaid' THEN RAISE EXCEPTION 'store: online order is not paid'; END IF;
  IF NEW.payment_status <> OLD.payment_status AND NOT (CASE WHEN NEW.payment_method = 'cod' THEN (OLD.payment_status, NEW.payment_status, NEW.status) IN (('unpaid', 'paid', 'delivered'), ('paid', 'refunded', 'returned'))
    WHEN NEW.payment_status = 'paid' THEN OLD.payment_status = 'unpaid' AND EXISTS (SELECT 1 FROM store.payments p WHERE p.order_id = NEW.id AND p.status = 'paid' AND p.amount_minor = NEW.total_minor AND p.currency = NEW.currency)
    ELSE (OLD.payment_status, NEW.payment_status) = ('paid', 'refunded') AND NEW.status IN ('cancelled', 'returned') END)
  THEN RAISE EXCEPTION 'store: illegal payment change'; END IF;
  RETURN NEW; END $$;

-- ───── أجهزة إشعارات الهاتف: لتطبيق المتجر وحده، منفصلة عن أجهزة WHSTO SOCIAL ─────
CREATE TABLE store.push_tokens (
  token varchar(512) PRIMARY KEY, user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE, locale varchar(8) NOT NULL DEFAULT 'ar', created_at timestamptz NOT NULL DEFAULT store.now_ms()
);
CREATE INDEX push_tokens_user_idx ON store.push_tokens (user_id);

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['reviews','push_tokens'] LOOP
    EXECUTE format('ALTER TABLE store.%I ENABLE ROW LEVEL SECURITY; ALTER TABLE store.%I FORCE ROW LEVEL SECURITY;', t, t);
  END LOOP; END $$;
CREATE POLICY sel ON store.reviews FOR SELECT USING (CASE WHEN store.ctx_store() IS NOT NULL THEN store_id = store.ctx_store() WHEN store.ctx_platform() THEN true
  ELSE user_id = store.ctx_user() OR (NOT hidden AND EXISTS (SELECT 1 FROM store.stores s WHERE s.id = store_id)) END);
-- لا رأي بلا شراء وصل فعلاً
CREATE POLICY ins ON store.reviews FOR INSERT WITH CHECK (store.ctx_store() IS NULL AND NOT store.ctx_platform() AND user_id = store.ctx_user() AND NOT hidden AND reply IS NULL
  AND EXISTS (SELECT 1 FROM store.orders o WHERE o.id = order_id AND o.store_id = reviews.store_id AND o.user_id = store.ctx_user() AND o.status = 'delivered')
  AND (product_id IS NULL OR EXISTS (SELECT 1 FROM store.order_items i WHERE i.order_id = reviews.order_id AND i.product_id = reviews.product_id)));
CREATE POLICY upd ON store.reviews FOR UPDATE USING (CASE WHEN store.ctx_store() IS NOT NULL THEN store_id = store.ctx_store() ELSE store.ctx_platform() OR user_id = store.ctx_user() END);
CREATE POLICY del ON store.reviews FOR DELETE USING (store.ctx_store() IS NULL AND user_id = store.ctx_user());
CREATE POLICY own ON store.push_tokens USING (user_id = store.ctx_user() OR store.ctx_platform()) WITH CHECK (user_id = store.ctx_user());
SELECT set_config('store.platform', '', true);
