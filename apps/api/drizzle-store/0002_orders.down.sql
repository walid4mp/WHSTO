-- يحذف السلات والطلبات والبلاغات وطرق التوصيل. أداة الرجوع ترفضه إن كان في المتجر بيانات (إلا بـ --with-data).
DROP TABLE store.cases, store.order_events, store.order_items, store.orders, store.cart_items, store.shipping_rates;
DROP FUNCTION store.guard_order(), store.guard_new_order(), store.guard_order_item();
ALTER TABLE store.inventory_movements NO FORCE ROW LEVEL SECURITY;
ALTER TABLE store.inventory_movements DISABLE TRIGGER append_only;
UPDATE store.inventory_movements SET reason = 'correction' WHERE reason IN ('order', 'cancel');
ALTER TABLE store.inventory_movements ENABLE TRIGGER append_only;
ALTER TABLE store.inventory_movements FORCE ROW LEVEL SECURITY;
ALTER TABLE store.inventory_movements DROP CONSTRAINT inventory_movements_reason_check;
ALTER TABLE store.inventory_movements ADD CONSTRAINT inventory_movements_reason_check CHECK (reason IN ('initial', 'restock', 'correction', 'damage', 'return'));
