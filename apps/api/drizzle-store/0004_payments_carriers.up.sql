-- WHSTO STORE: الدفع الإلكتروني وشركات التوصيل بحساب البائع نفسه. لا يمر أي مبلغ عبر WHSTO، ولا يغيّر أي صف قائم.
-- مفاتيح البائع مشفّرة قبل أن تصل إلى هنا (AES-256-GCM بمفتاح الخادم)، ولا تعود في أي رد.
CREATE TABLE store.connections (
  store_id uuid NOT NULL REFERENCES store.stores (id) ON DELETE CASCADE, provider varchar(12) NOT NULL CHECK (provider IN ('chargily', 'yalidine', 'zrexpress')),
  secret text NOT NULL, hint varchar(8) NOT NULL, live boolean NOT NULL DEFAULT true, active boolean NOT NULL DEFAULT true, wilaya smallint CHECK (wilaya BETWEEN 1 AND 99),
  created_at timestamptz NOT NULL DEFAULT store.now_ms(), updated_at timestamptz NOT NULL DEFAULT store.now_ms(), PRIMARY KEY (store_id, provider)
);

-- محاولات دفع الطلب. ref: رقم صفحة الدفع لدى المزود. paid تُكتب بعد سؤال المزود نفسه، لا من المتصفح
CREATE TABLE store.payments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), store_id uuid NOT NULL, order_id uuid NOT NULL, provider varchar(12) NOT NULL DEFAULT 'chargily' CHECK (provider = 'chargily'),
  ref varchar(80), url text, amount_minor bigint NOT NULL CHECK (amount_minor > 0), currency char(3) NOT NULL, live boolean NOT NULL,
  status varchar(8) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'failed')),
  created_at timestamptz NOT NULL DEFAULT store.now_ms(), checked_at timestamptz NOT NULL DEFAULT store.now_ms(),
  FOREIGN KEY (store_id, order_id) REFERENCES store.orders (store_id, id) ON DELETE CASCADE, UNIQUE (provider, ref), CHECK (status <> 'paid' OR ref IS NOT NULL)
);
CREATE INDEX payments_order_idx ON store.payments (store_id, order_id, created_at);
-- صفحة دفع واحدة مفتوحة لكل طلب، فلا يُدفع مرتين
CREATE UNIQUE INDEX payments_pending_uq ON store.payments (order_id) WHERE status = 'pending';

-- طرد لدى شركة التوصيل. unknown: انقطع الرد، فلا نعرف هل أُنشئ
CREATE TABLE store.parcels (
  order_id uuid PRIMARY KEY, store_id uuid NOT NULL, provider varchar(12) NOT NULL CHECK (provider IN ('yalidine', 'zrexpress')),
  status varchar(8) NOT NULL DEFAULT 'sending' CHECK (status IN ('sending', 'created', 'unknown')), tracking varchar(80), label text, state varchar(120),
  created_at timestamptz NOT NULL DEFAULT store.now_ms(), checked_at timestamptz NOT NULL DEFAULT store.now_ms(),
  FOREIGN KEY (store_id, order_id) REFERENCES store.orders (store_id, id) ON DELETE CASCADE, CHECK ((status = 'created') = (tracking IS NOT NULL))
);
CREATE INDEX parcels_store_idx ON store.parcels (store_id);

ALTER TABLE store.orders DROP CONSTRAINT orders_payment_method_check;
ALTER TABLE store.orders ADD CONSTRAINT orders_payment_method_check CHECK (payment_method IN ('cod', 'online'));
ALTER TABLE store.order_events DROP CONSTRAINT order_events_by_check;
ALTER TABLE store.order_events ADD CONSTRAINT order_events_by_check CHECK (by IN ('customer', 'seller', 'system'));
CREATE INDEX orders_unpaid_idx ON store.orders (created_at) WHERE payment_method = 'online' AND payment_status = 'unpaid' AND status = 'placed';

-- الدفع عند الاستلام كما كان تماماً. الإلكتروني: لا يُجهَّز قبل الدفع، ولا يصير مدفوعاً إلا بدفعة مؤكدة بالمبلغ نفسه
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

CREATE FUNCTION store.guard_payment() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
  IF (NEW.id, NEW.store_id, NEW.order_id, NEW.provider, NEW.amount_minor, NEW.currency, NEW.live, NEW.created_at) IS DISTINCT FROM (OLD.id, OLD.store_id, OLD.order_id, OLD.provider, OLD.amount_minor, OLD.currency, OLD.live, OLD.created_at)
    OR (OLD.ref IS NOT NULL AND (NEW.ref, NEW.url) IS DISTINCT FROM (OLD.ref, OLD.url)) OR (OLD.status = 'paid' AND NEW.status <> 'paid') THEN RAISE EXCEPTION 'store: payment is immutable'; END IF;
  RETURN NEW; END $$;
CREATE TRIGGER guard BEFORE UPDATE ON store.payments FOR EACH ROW EXECUTE FUNCTION store.guard_payment();
CREATE FUNCTION store.guard_new_payment() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
  IF NEW.status <> 'pending' OR NOT EXISTS (SELECT 1 FROM store.orders o WHERE o.id = NEW.order_id AND o.payment_method = 'online' AND o.payment_status = 'unpaid' AND o.status = 'placed' AND o.total_minor = NEW.amount_minor AND o.currency = NEW.currency)
  THEN RAISE EXCEPTION 'store: payment does not match the order'; END IF; RETURN NEW; END $$;
CREATE TRIGGER guard_new BEFORE INSERT ON store.payments FOR EACH ROW EXECUTE FUNCTION store.guard_new_payment();

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['connections','payments','parcels'] LOOP
    EXECUTE format('ALTER TABLE store.%I ENABLE ROW LEVEL SECURITY; ALTER TABLE store.%I FORCE ROW LEVEL SECURITY;', t, t);
  END LOOP; END $$;
CREATE POLICY own ON store.connections USING (store_id = store.ctx_store()) WITH CHECK (store_id = store.ctx_store());
CREATE POLICY sel ON store.payments FOR SELECT USING (EXISTS (SELECT 1 FROM store.orders o WHERE o.id = order_id));
CREATE POLICY ins ON store.payments FOR INSERT WITH CHECK (store_id = store.ctx_store());
CREATE POLICY upd ON store.payments FOR UPDATE USING (store_id = store.ctx_store());
CREATE POLICY own ON store.parcels USING (store_id = store.ctx_store()) WITH CHECK (store_id = store.ctx_store());
