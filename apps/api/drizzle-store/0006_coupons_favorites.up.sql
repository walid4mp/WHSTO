-- قسائم خصم يصنعها البائع لمتجره، ومفضلة لصاحب الحساب. إضافة فقط: الطلبات القائمة خصمها صفر
CREATE TABLE store.coupons (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), store_id uuid NOT NULL REFERENCES store.stores (id) ON DELETE CASCADE,
  code varchar(24) NOT NULL CHECK (code ~ '^[A-Z0-9]{3,24}$'), percent smallint CHECK (percent BETWEEN 1 AND 90), amount_minor bigint CHECK (amount_minor > 0), min_minor bigint NOT NULL DEFAULT 0 CHECK (min_minor >= 0),
  max_uses integer CHECK (max_uses > 0), used integer NOT NULL DEFAULT 0 CHECK (used >= 0 AND (max_uses IS NULL OR used <= max_uses)), ends_at timestamptz, active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT store.now_ms(), UNIQUE (store_id, code), UNIQUE (store_id, id), CHECK ((percent IS NULL) <> (amount_minor IS NULL))
);
-- ما وُعد به الزبون لا يتغير: لتعديل الخصم تُصنع قسيمة جديدة
CREATE FUNCTION store.guard_coupon() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
  IF (NEW.id, NEW.store_id, NEW.code, NEW.percent, NEW.amount_minor, NEW.min_minor, NEW.created_at) IS DISTINCT FROM (OLD.id, OLD.store_id, OLD.code, OLD.percent, OLD.amount_minor, OLD.min_minor, OLD.created_at) THEN RAISE EXCEPTION 'store: coupon terms are immutable'; END IF;
  RETURN NEW; END $$;
CREATE TRIGGER guard BEFORE UPDATE ON store.coupons FOR EACH ROW EXECUTE FUNCTION store.guard_coupon();

ALTER TABLE store.orders ADD COLUMN discount_minor bigint NOT NULL DEFAULT 0, ADD COLUMN coupon_id uuid, ADD COLUMN coupon_code varchar(24),
  ADD CONSTRAINT orders_coupon_fk FOREIGN KEY (store_id, coupon_id) REFERENCES store.coupons (store_id, id),
  ADD CONSTRAINT orders_discount_check CHECK (discount_minor BETWEEN 0 AND subtotal_minor AND (coupon_id IS NULL) = (discount_minor = 0) AND (coupon_id IS NULL) = (coupon_code IS NULL));
DO $$ DECLARE c text; BEGIN
  SELECT conname INTO STRICT c FROM pg_constraint WHERE conrelid = 'store.orders'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) ~ 'total_minor = \(subtotal_minor \+ shipping_minor\)';
  EXECUTE format('ALTER TABLE store.orders DROP CONSTRAINT %I', c);
END $$;
ALTER TABLE store.orders ADD CONSTRAINT orders_total_check CHECK (total_minor = subtotal_minor - discount_minor + shipping_minor);
CREATE INDEX orders_coupon_idx ON store.orders (store_id, coupon_id) WHERE coupon_id IS NOT NULL;
CREATE FUNCTION store.guard_order_discount() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
  IF (NEW.discount_minor, NEW.coupon_id, NEW.coupon_code) IS DISTINCT FROM (OLD.discount_minor, OLD.coupon_id, OLD.coupon_code) THEN RAISE EXCEPTION 'store: order terms are immutable'; END IF;
  RETURN NEW; END $$;
CREATE TRIGGER guard_discount BEFORE UPDATE ON store.orders FOR EACH ROW EXECUTE FUNCTION store.guard_order_discount();

CREATE TABLE store.favorites (
  user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE, product_id uuid NOT NULL REFERENCES store.products (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT store.now_ms(), PRIMARY KEY (user_id, product_id)
);
CREATE INDEX favorites_product_idx ON store.favorites (product_id);

ALTER TABLE store.coupons ENABLE ROW LEVEL SECURITY; ALTER TABLE store.coupons FORCE ROW LEVEL SECURITY;
ALTER TABLE store.favorites ENABLE ROW LEVEL SECURITY; ALTER TABLE store.favorites FORCE ROW LEVEL SECURITY;
CREATE POLICY own ON store.coupons USING (store_id = store.ctx_store()) WITH CHECK (store_id = store.ctx_store());
CREATE POLICY own ON store.favorites USING (user_id = store.ctx_user()) WITH CHECK (user_id = store.ctx_user());
