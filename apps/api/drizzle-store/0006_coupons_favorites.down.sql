-- يحذف القسائم والمفضلة. يتوقف إن وُجد طلب بخصم: مجموعه لا يصح بلا عمود الخصم
SELECT set_config('store.platform', 'on', true);
DO $$ BEGIN IF EXISTS (SELECT 1 FROM store.orders WHERE discount_minor > 0) THEN RAISE EXCEPTION 'store: discounted orders exist'; END IF; END $$;
DROP TABLE store.favorites;
DROP TRIGGER guard_discount ON store.orders; DROP FUNCTION store.guard_order_discount();
DROP INDEX store.orders_coupon_idx;
ALTER TABLE store.orders DROP CONSTRAINT orders_total_check, DROP CONSTRAINT orders_discount_check, DROP CONSTRAINT orders_coupon_fk, DROP COLUMN discount_minor, DROP COLUMN coupon_id, DROP COLUMN coupon_code,
  ADD CONSTRAINT orders_check CHECK (total_minor = subtotal_minor + shipping_minor);
DROP TABLE store.coupons; DROP FUNCTION store.guard_coupon();
SELECT set_config('store.platform', '', true);
