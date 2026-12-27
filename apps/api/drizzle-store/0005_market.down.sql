-- يحذف التقييمات وأجهزة الإشعارات. يتوقف إن وُجد طلب بلا حساب: لا مكان له قبل هذه الهجرة. التصنيفات المستعملة أو المعدّلة تبقى
SELECT set_config('store.platform', 'on', true);
DO $$ BEGIN IF EXISTS (SELECT 1 FROM store.orders WHERE guest_key IS NOT NULL) THEN RAISE EXCEPTION 'store: guest orders exist'; END IF; END $$;
DROP TABLE store.push_tokens, store.reviews;
DROP FUNCTION store.guard_review();
DROP POLICY sel ON store.orders; DROP POLICY ins ON store.orders; DROP POLICY upd ON store.orders;
CREATE POLICY sel ON store.orders FOR SELECT USING (CASE WHEN store.ctx_store() IS NOT NULL THEN store_id = store.ctx_store() WHEN store.ctx_platform() THEN true ELSE user_id = store.ctx_user() END);
CREATE POLICY ins ON store.orders FOR INSERT WITH CHECK (user_id = store.ctx_user() AND store_id = store.ctx_store());
CREATE POLICY upd ON store.orders FOR UPDATE USING (store_id = store.ctx_store() OR (store.ctx_store() IS NULL AND user_id = store.ctx_user()));
CREATE OR REPLACE FUNCTION store.guard_order() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
  IF (NEW.id, NEW.number, NEW.checkout_id, NEW.user_id, NEW.store_id, NEW.store_name, NEW.currency, NEW.subtotal_minor, NEW.shipping_minor, NEW.payment_method, NEW.shipping, NEW.created_at)
     IS DISTINCT FROM (OLD.id, OLD.number, OLD.checkout_id, OLD.user_id, OLD.store_id, OLD.store_name, OLD.currency, OLD.subtotal_minor, OLD.shipping_minor, OLD.payment_method, OLD.shipping, OLD.created_at)
  THEN RAISE EXCEPTION 'store: order terms are immutable'; END IF;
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
DROP INDEX store.orders_guest_phone_idx;
ALTER TABLE store.orders DROP CONSTRAINT orders_guest_uq, DROP CONSTRAINT orders_customer_check, DROP COLUMN guest_key, ALTER COLUMN user_id SET NOT NULL;
DROP FUNCTION store.ctx_guest();
ALTER TABLE store.stores DROP CONSTRAINT stores_rating_check, DROP COLUMN rating_sum, DROP COLUMN rating_count;
ALTER TABLE store.products DROP CONSTRAINT products_rating_check, DROP COLUMN sold, DROP COLUMN rating_sum, DROP COLUMN rating_count;
DELETE FROM store.categories c WHERE c.slug IN ('women','men','kids','shoes-bags','beauty','jewelry','phones','electronics','appliances','kitchen','home','sports','auto-tools','books','crafts','food')
  AND NOT EXISTS (SELECT 1 FROM store.products p WHERE p.category_id = c.id) AND NOT EXISTS (SELECT 1 FROM store.categories k WHERE k.parent_id = c.id);
SELECT set_config('store.platform', '', true);
