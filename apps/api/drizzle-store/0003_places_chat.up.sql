-- WHSTO STORE: البلديات ومناطق البيع وموقع المتجر، والمحادثة بين الزبون والمتجر. لا يغيّر أي صف قائم.
-- رموز المناطق: 1–69 ولاية، ومن 101 بلدية (packages/store-api/src/dz.ts). الخادم يتحقق من وجودها.
ALTER TABLE store.addresses ADD COLUMN commune integer CHECK (commune > 100);

-- موقع المحل يراه العموم، ولا يُحفظ إلا بطلب البائع. pinned=false: مركز البلدية لا المكان نفسه
ALTER TABLE store.stores
  ADD COLUMN commune integer CHECK (commune > 100), ADD COLUMN lat double precision CHECK (lat BETWEEN -90 AND 90), ADD COLUMN lng double precision CHECK (lng BETWEEN -180 AND 180),
  ADD COLUMN pinned boolean NOT NULL DEFAULT false, ADD COLUMN place_note varchar(200),
  ADD CONSTRAINT stores_place_check CHECK ((lat IS NULL) = (lng IS NULL) AND (lat IS NOT NULL OR (commune IS NULL AND place_note IS NULL AND NOT pinned)));

-- zones فارغة: كل البلد. وإلا فالولايات والبلديات المذكورة وحدها
ALTER TABLE store.shipping_rates
  ADD COLUMN kind varchar(8) NOT NULL DEFAULT 'home' CHECK (kind IN ('home', 'desk', 'pickup')), ADD COLUMN zones integer[] NOT NULL DEFAULT '{}',
  ADD CONSTRAINT shipping_rates_zones_check CHECK (zones = '{}' OR countries = ARRAY['DZ']);

-- محادثة واحدة لكل زبون مع كل متجر
CREATE TABLE store.chats (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), store_id uuid NOT NULL REFERENCES store.stores (id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  last_text varchar(160) NOT NULL DEFAULT '', last_by varchar(8) NOT NULL DEFAULT 'customer' CHECK (last_by IN ('customer', 'seller')), last_at timestamptz NOT NULL DEFAULT store.now_ms(),
  customer_read_at timestamptz, seller_read_at timestamptz, blocked boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL DEFAULT store.now_ms(),
  UNIQUE (store_id, user_id), UNIQUE (store_id, id)
);
CREATE INDEX chats_store_idx ON store.chats (store_id, last_at DESC, id DESC);
CREATE INDEX chats_user_idx ON store.chats (user_id, last_at DESC, id DESC);
CREATE TABLE store.chat_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), store_id uuid NOT NULL, chat_id uuid NOT NULL, by varchar(8) NOT NULL CHECK (by IN ('customer', 'seller')),
  actor_id uuid REFERENCES public.users (id) ON DELETE SET NULL, body varchar(2000) NOT NULL CHECK (body <> ''), product_id uuid, created_at timestamptz NOT NULL DEFAULT store.now_ms(),
  FOREIGN KEY (store_id, chat_id) REFERENCES store.chats (store_id, id) ON DELETE CASCADE, FOREIGN KEY (store_id, product_id) REFERENCES store.products (store_id, id)
);
CREATE INDEX chat_messages_chat_idx ON store.chat_messages (store_id, chat_id, created_at DESC, id DESC);
CREATE INDEX chat_messages_product_idx ON store.chat_messages (store_id, product_id) WHERE product_id IS NOT NULL;

CREATE FUNCTION store.guard_chat() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
  IF (NEW.id, NEW.store_id, NEW.user_id, NEW.created_at) IS DISTINCT FROM (OLD.id, OLD.store_id, OLD.user_id, OLD.created_at) THEN RAISE EXCEPTION 'store: chat parties are immutable'; END IF;
  IF store.ctx_store() IS NULL AND (NEW.blocked, NEW.seller_read_at) IS DISTINCT FROM (OLD.blocked, OLD.seller_read_at) THEN RAISE EXCEPTION 'store: only the seller can change this'; END IF;
  RETURN NEW; END $$;
CREATE TRIGGER guard BEFORE UPDATE ON store.chats FOR EACH ROW EXECUTE FUNCTION store.guard_chat();
CREATE TRIGGER append_only BEFORE UPDATE OF store_id, chat_id, by, body, product_id, created_at ON store.chat_messages FOR EACH ROW EXECUTE FUNCTION store.deny_change();

ALTER TABLE store.chats ENABLE ROW LEVEL SECURITY; ALTER TABLE store.chats FORCE ROW LEVEL SECURITY;
ALTER TABLE store.chat_messages ENABLE ROW LEVEL SECURITY; ALTER TABLE store.chat_messages FORCE ROW LEVEL SECURITY;
-- الطرفان وحدهما: ولا الإدارة تقرأ المحادثات
CREATE POLICY sel ON store.chats FOR SELECT USING (CASE WHEN store.ctx_store() IS NOT NULL THEN store_id = store.ctx_store() ELSE user_id = store.ctx_user() END);
-- الزبون وحده يبدأ المحادثة
CREATE POLICY ins ON store.chats FOR INSERT WITH CHECK (store.ctx_store() IS NULL AND user_id = store.ctx_user() AND NOT blocked AND EXISTS (SELECT 1 FROM store.stores s WHERE s.id = store_id));
CREATE POLICY upd ON store.chats FOR UPDATE USING (CASE WHEN store.ctx_store() IS NOT NULL THEN store_id = store.ctx_store() ELSE user_id = store.ctx_user() END);
CREATE POLICY del ON store.chats FOR DELETE USING (store.ctx_store() IS NULL AND user_id = store.ctx_user());
CREATE POLICY sel ON store.chat_messages FOR SELECT USING (EXISTS (SELECT 1 FROM store.chats c WHERE c.id = chat_id));
CREATE POLICY ins ON store.chat_messages FOR INSERT WITH CHECK (actor_id = store.ctx_user() AND CASE WHEN store.ctx_store() IS NOT NULL THEN by = 'seller' AND store_id = store.ctx_store()
  ELSE by = 'customer' AND EXISTS (SELECT 1 FROM store.chats c WHERE c.id = chat_id AND NOT c.blocked) END);
