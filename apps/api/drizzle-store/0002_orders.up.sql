-- WHSTO STORE: التوصيل والسلة والطلبات والبلاغات. الدفع عند الاستلام فقط: لا مزود دفع ولا رصيد هنا.
CREATE TABLE store.shipping_rates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), store_id uuid NOT NULL REFERENCES store.stores (id) ON DELETE CASCADE,
  name varchar(80) NOT NULL, countries text[] NOT NULL DEFAULT '{}',                     -- فارغة: كل الدول التي ليست لها طريقة تخصها
  price_minor bigint NOT NULL CHECK (price_minor >= 0), free_over_minor bigint CHECK (free_over_minor > 0),
  min_days smallint CHECK (min_days >= 0), max_days smallint CHECK (max_days >= min_days),
  active boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL DEFAULT store.now_ms()
);
CREATE INDEX shipping_rates_store_idx ON store.shipping_rates (store_id);

CREATE TABLE store.cart_items (
  user_id uuid NOT NULL REFERENCES store.customers (user_id) ON DELETE CASCADE, store_id uuid NOT NULL, variant_id uuid NOT NULL,
  qty integer NOT NULL CHECK (qty BETWEEN 1 AND 99), created_at timestamptz NOT NULL DEFAULT store.now_ms(),
  PRIMARY KEY (user_id, variant_id), FOREIGN KEY (store_id, variant_id) REFERENCES store.product_variants (store_id, id) ON DELETE CASCADE
);
CREATE INDEX cart_items_variant_idx ON store.cart_items (store_id, variant_id);

-- طلب لكل متجر. checkout_id يجمع طلبات الشراء الواحد ويمنع تكراره، ولا يُكشف للبائع
CREATE TABLE store.orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), number varchar(12) NOT NULL UNIQUE, checkout_id uuid NOT NULL,
  user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE RESTRICT, store_id uuid NOT NULL REFERENCES store.stores (id) ON DELETE RESTRICT,
  store_name varchar(80) NOT NULL, status varchar(12) NOT NULL DEFAULT 'placed' CHECK (status IN ('placed', 'confirmed', 'shipped', 'delivered', 'cancelled', 'returned')),
  payment_method varchar(12) NOT NULL DEFAULT 'cod' CHECK (payment_method IN ('cod')),
  payment_status varchar(12) NOT NULL DEFAULT 'unpaid' CHECK (payment_status IN ('unpaid', 'paid', 'refunded')),
  currency char(3) NOT NULL, subtotal_minor bigint NOT NULL CHECK (subtotal_minor >= 0), shipping_minor bigint NOT NULL CHECK (shipping_minor >= 0),
  total_minor bigint NOT NULL CHECK (total_minor = subtotal_minor + shipping_minor),
  shipping jsonb NOT NULL, address jsonb NOT NULL, note varchar(500), tracking jsonb, search_text text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT store.now_ms(), updated_at timestamptz NOT NULL DEFAULT store.now_ms(),
  UNIQUE (user_id, checkout_id, store_id), UNIQUE (store_id, id)
);
CREATE INDEX orders_store_idx ON store.orders (store_id, created_at DESC, id DESC);
CREATE INDEX orders_user_idx ON store.orders (user_id, created_at DESC, id DESC);
CREATE INDEX orders_list_idx ON store.orders (created_at DESC, id DESC);

-- نسخة ثابتة مما اشتراه الزبون: تعديل المنتج لاحقاً لا يغيّر طلباً سابقاً
CREATE TABLE store.order_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), store_id uuid NOT NULL, order_id uuid NOT NULL, product_id uuid NOT NULL, variant_id uuid NOT NULL,
  title jsonb NOT NULL, options jsonb NOT NULL DEFAULT '{}', sku varchar(64), media_id uuid REFERENCES public.media (id) ON DELETE RESTRICT,
  price_minor bigint NOT NULL CHECK (price_minor >= 0), qty integer NOT NULL CHECK (qty BETWEEN 1 AND 99),
  stock_taken boolean NOT NULL, position smallint NOT NULL DEFAULT 0,
  FOREIGN KEY (store_id, order_id) REFERENCES store.orders (store_id, id) ON DELETE CASCADE,
  FOREIGN KEY (store_id, product_id) REFERENCES store.products (store_id, id), FOREIGN KEY (store_id, variant_id) REFERENCES store.product_variants (store_id, id)
);
CREATE INDEX order_items_order_idx ON store.order_items (store_id, order_id);
CREATE INDEX order_items_media_idx ON store.order_items (media_id) WHERE media_id IS NOT NULL;
CREATE INDEX order_items_variant_idx ON store.order_items (store_id, variant_id);
CREATE INDEX order_items_product_idx ON store.order_items (store_id, product_id);

CREATE TABLE store.order_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), store_id uuid NOT NULL, order_id uuid NOT NULL,
  type varchar(12) NOT NULL CHECK (type IN ('placed', 'confirmed', 'shipped', 'delivered', 'cancelled', 'returned', 'paid', 'refunded')),
  by varchar(8) NOT NULL CHECK (by IN ('customer', 'seller')), actor_id uuid REFERENCES public.users (id) ON DELETE SET NULL,
  note varchar(500), created_at timestamptz NOT NULL DEFAULT store.now_ms(),
  FOREIGN KEY (store_id, order_id) REFERENCES store.orders (store_id, id) ON DELETE CASCADE
);
CREATE INDEX order_events_order_idx ON store.order_events (store_id, order_id, created_at);

-- بلاغ متسوق أو اعتراض بائع. البائع لا يرى البلاغات ولا أصحابها
CREATE TABLE store.cases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), kind varchar(8) NOT NULL CHECK (kind IN ('report', 'appeal')),
  user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE, store_id uuid NOT NULL REFERENCES store.stores (id) ON DELETE CASCADE,
  product_id uuid, order_id uuid, reason varchar(16) NOT NULL CHECK (reason IN ('counterfeit', 'prohibited', 'misleading', 'order_problem', 'other', 'appeal')),
  details varchar(1000) NOT NULL, status varchar(8) NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'accepted', 'rejected')),
  reply varchar(500), created_at timestamptz NOT NULL DEFAULT store.now_ms(), resolved_at timestamptz,
  FOREIGN KEY (store_id, product_id) REFERENCES store.products (store_id, id) ON DELETE CASCADE, FOREIGN KEY (store_id, order_id) REFERENCES store.orders (store_id, id) ON DELETE CASCADE,
  CHECK ((status = 'open') = (resolved_at IS NULL))
);
CREATE INDEX cases_list_idx ON store.cases (created_at DESC, id DESC);
CREATE INDEX cases_product_idx ON store.cases (store_id, product_id) WHERE product_id IS NOT NULL;
CREATE INDEX cases_order_idx ON store.cases (store_id, order_id) WHERE order_id IS NOT NULL;
-- بلاغ مفتوح واحد للشخص عن الشيء نفسه
CREATE UNIQUE INDEX cases_open_uq ON store.cases (user_id, kind, store_id, product_id, order_id) NULLS NOT DISTINCT WHERE status = 'open';

ALTER TABLE store.inventory_movements DROP CONSTRAINT inventory_movements_reason_check;
ALTER TABLE store.inventory_movements ADD CONSTRAINT inventory_movements_reason_check CHECK (reason IN ('initial', 'restock', 'correction', 'damage', 'return', 'order', 'cancel'));

-- ───── حراسة الطلب ─────
CREATE FUNCTION store.guard_order() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
  IF (NEW.id, NEW.number, NEW.checkout_id, NEW.user_id, NEW.store_id, NEW.store_name, NEW.currency, NEW.subtotal_minor, NEW.shipping_minor, NEW.payment_method, NEW.shipping, NEW.created_at)
     IS DISTINCT FROM (OLD.id, OLD.number, OLD.checkout_id, OLD.user_id, OLD.store_id, OLD.store_name, OLD.currency, OLD.subtotal_minor, OLD.shipping_minor, OLD.payment_method, OLD.shipping, OLD.created_at)
  THEN RAISE EXCEPTION 'store: order terms are immutable'; END IF;
  -- العنوان والملاحظة لا يتغيران، بل يُمحيان عند حذف الحساب
  IF (NEW.address <> OLD.address AND NEW.address <> '{}') OR (NEW.note IS DISTINCT FROM OLD.note AND NEW.note IS NOT NULL) THEN RAISE EXCEPTION 'store: order address is immutable'; END IF;
  IF store.ctx_store() IS NULL AND (NEW.status, NEW.payment_status, NEW.tracking) IS DISTINCT FROM (OLD.status, OLD.payment_status, OLD.tracking) THEN RAISE EXCEPTION 'store: order changes need a store context'; END IF;
  IF NEW.status <> OLD.status AND (OLD.status, NEW.status) NOT IN (('placed', 'confirmed'), ('placed', 'cancelled'), ('confirmed', 'shipped'), ('confirmed', 'delivered'), ('confirmed', 'cancelled'), ('shipped', 'delivered'), ('shipped', 'returned'), ('delivered', 'returned'))
  THEN RAISE EXCEPTION 'store: illegal order transition'; END IF;
  IF NEW.payment_status <> OLD.payment_status AND NOT ((OLD.payment_status, NEW.payment_status, NEW.status) IN (('unpaid', 'paid', 'delivered'), ('paid', 'refunded', 'returned')))
  THEN RAISE EXCEPTION 'store: illegal payment change'; END IF;
  RETURN NEW; END $$;
CREATE TRIGGER guard BEFORE UPDATE ON store.orders FOR EACH ROW EXECUTE FUNCTION store.guard_order();
CREATE FUNCTION store.guard_new_order() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
  IF NEW.status <> 'placed' OR NEW.payment_status <> 'unpaid' OR NEW.created_at <> store.now_ms() THEN RAISE EXCEPTION 'store: new orders start unpaid'; END IF; RETURN NEW; END $$;
CREATE TRIGGER guard_new BEFORE INSERT ON store.orders FOR EACH ROW EXECUTE FUNCTION store.guard_new_order();
-- لا تُضاف أصناف إلى طلب بعد إنشائه
CREATE FUNCTION store.guard_order_item() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM store.orders WHERE id = NEW.order_id AND created_at = store.now_ms()) THEN RAISE EXCEPTION 'store: order items are fixed'; END IF; RETURN NEW; END $$;
CREATE TRIGGER guard BEFORE INSERT ON store.order_items FOR EACH ROW EXECUTE FUNCTION store.guard_order_item();
CREATE TRIGGER append_only BEFORE UPDATE ON store.order_items FOR EACH ROW EXECUTE FUNCTION store.deny_change();
CREATE TRIGGER append_only BEFORE UPDATE OF store_id, order_id, type, by, note, created_at ON store.order_events FOR EACH ROW EXECUTE FUNCTION store.deny_change();

-- ───── العزل ─────
DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['shipping_rates','cart_items','orders','order_items','order_events','cases'] LOOP
    EXECUTE format('ALTER TABLE store.%I ENABLE ROW LEVEL SECURITY; ALTER TABLE store.%I FORCE ROW LEVEL SECURITY;', t, t);
  END LOOP; END $$;

CREATE POLICY sel ON store.shipping_rates FOR SELECT USING (CASE WHEN store.ctx_store() IS NOT NULL THEN store_id = store.ctx_store() ELSE active AND EXISTS (SELECT 1 FROM store.stores s WHERE s.id = store_id) END);
CREATE POLICY own ON store.shipping_rates USING (store_id = store.ctx_store()) WITH CHECK (store_id = store.ctx_store());
CREATE POLICY own ON store.cart_items USING (user_id = store.ctx_user()) WITH CHECK (user_id = store.ctx_user());

CREATE POLICY sel ON store.orders FOR SELECT USING (CASE WHEN store.ctx_store() IS NOT NULL THEN store_id = store.ctx_store() WHEN store.ctx_platform() THEN true ELSE user_id = store.ctx_user() END);
CREATE POLICY ins ON store.orders FOR INSERT WITH CHECK (user_id = store.ctx_user() AND store_id = store.ctx_store());
CREATE POLICY upd ON store.orders FOR UPDATE USING (store_id = store.ctx_store() OR (store.ctx_store() IS NULL AND user_id = store.ctx_user()));
CREATE POLICY sel ON store.order_items FOR SELECT USING (EXISTS (SELECT 1 FROM store.orders o WHERE o.id = order_id));
CREATE POLICY ins ON store.order_items FOR INSERT WITH CHECK (store_id = store.ctx_store());
CREATE POLICY sel ON store.order_events FOR SELECT USING (EXISTS (SELECT 1 FROM store.orders o WHERE o.id = order_id));
CREATE POLICY ins ON store.order_events FOR INSERT WITH CHECK (store_id = store.ctx_store());

CREATE POLICY sel ON store.cases FOR SELECT USING (store.ctx_platform() OR user_id = store.ctx_user());
CREATE POLICY ins ON store.cases FOR INSERT WITH CHECK (user_id = store.ctx_user() AND status = 'open' AND reply IS NULL);
CREATE POLICY upd ON store.cases FOR UPDATE USING (store.ctx_platform());
CREATE POLICY del ON store.cases FOR DELETE USING (user_id = store.ctx_user());
