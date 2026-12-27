-- يحذف مفاتيح الدفع وشركات التوصيل وسجل الدفعات والطرود. يتوقف إن وُجد طلب دُفع أو سيُدفع إلكترونياً: حذفه يضيّع سجلاً مالياً
DO $$ BEGIN IF EXISTS (SELECT 1 FROM store.orders WHERE payment_method <> 'cod') OR EXISTS (SELECT 1 FROM store.order_events WHERE by = 'system') THEN RAISE EXCEPTION 'store: online orders exist'; END IF; END $$;
DROP TABLE store.parcels, store.payments, store.connections;
DROP FUNCTION store.guard_payment();
DROP FUNCTION store.guard_new_payment();
DROP INDEX store.orders_unpaid_idx;
ALTER TABLE store.order_events DROP CONSTRAINT order_events_by_check;
ALTER TABLE store.order_events ADD CONSTRAINT order_events_by_check CHECK (by IN ('customer', 'seller'));
ALTER TABLE store.orders DROP CONSTRAINT orders_payment_method_check;
ALTER TABLE store.orders ADD CONSTRAINT orders_payment_method_check CHECK (payment_method IN ('cod'));
CREATE OR REPLACE FUNCTION store.guard_order() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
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
