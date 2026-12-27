import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { endpoints as E, StoreApiError, type Cart, type ShopperOrder } from "@whsto/store-api";
import { CONTACT, GUEST_KEYS, GUEST_LINES, packLines, readKeys, readLines, type Contact, type GuestLine } from "@whsto/store-shared";
import { store } from "./api";
import { useAuth } from "./auth";
import { kv } from "./storage";

const K = { lines: "whsto.store.cart", keys: "whsto.store.guest", contact: "whsto.store.contact" };
type Local = { lines: GuestLine[]; /** مفتاح لكل شراء بلا حساب: به وحده يُفتح الطلب */ keys: string[]; contact: Contact };
type At = { country?: string; commune?: number };
type Api = {
  count: number; /** يتسوق بلا حساب */ guest: boolean; keys: string[]; contact: Contact;
  load(at?: At): Promise<{ cart: Cart }>; add(variantId: string, qty: number): Promise<void>; put(variantId: string, qty: number): Promise<void>;
  saveContact(c: Contact): void; keepKey(k: string): Promise<void>; dropKey(k: string): void; guestOrders(): Promise<(ShopperOrder & { key: string })[]>;
};
const C = createContext<Api>(null!);
export const useCart = () => useContext(C);
/** سلة واحدة للشاشات: في الخادم لصاحب الحساب، وعلى الهاتف لمن يتسوق بلا حساب. عند الدخول تنتقل السلة والطلبات إلى الحساب */
export function CartProvider({ children }: { children: ReactNode }) {
  const { me, waiting, ready } = useAuth(), id = me?.id, [n, setN] = useState(0), [local, show] = useState<Local>({ lines: [], keys: [], contact: CONTACT }), now = useRef(local), [booted, setBooted] = useState(false);
  const save = useCallback(async (p: Partial<Local>) => {
    now.current = { ...now.current, ...p }; show(now.current);
    await Promise.all([p.lines && kv.set(K.lines, packLines(p.lines)), p.keys && kv.set(K.keys, p.keys.join(",")), p.contact && kv.set(K.contact, JSON.stringify(p.contact))]);
  }, []);
  useEffect(() => { void Promise.all([kv.get(K.lines), kv.get(K.keys), kv.get(K.contact)]).then(([l, k, c]) => {
    let contact = CONTACT; try { contact = { ...CONTACT, ...(JSON.parse(c ?? "{}") as Partial<Contact>) }; } catch { /* محفوظ تالف */ }
    now.current = { lines: readLines(l), keys: readKeys(k), contact }; show(now.current);
  }).catch(() => {}).finally(() => setBooted(true)); }, []);
  useEffect(() => {
    if (!id || !booted) return;
    let on = true;
    void (async () => {
      if (now.current.keys.length) { await store.call(E.claimOrders, { body: { keys: now.current.keys } }); await save({ keys: [], contact: CONTACT }); }
      for (const l of [...now.current.lines]) {
        if (!on) return;
        // صنف نفد أو من متجره: يُترك. انقطاع الشبكة: يبقى للمرة القادمة
        await store.call(E.addToCart, { body: l }).catch((e: unknown) => { if (!(e instanceof StoreApiError) || e.status === 0 || e.status >= 500) throw e; });
        await save({ lines: now.current.lines.filter((x) => x.variantId !== l.variantId) });
      }
    })().catch(() => {}).then(() => store.call(E.cart, {})).then((r) => { if (on) setN(r.cart.count); }, () => {});
    return () => { on = false; };
  }, [id, booted, save]);
  const v = useMemo<Api>(() => {
    const guest = !id;
    return {
      guest: guest && !waiting, keys: local.keys, contact: local.contact, count: guest ? local.lines.length : n,
      async load(at = {}) {
        if (!guest) { const r = await store.call(E.cart, { query: at }); setN(r.cart.count); return r; }
        const r = await store.call(E.guestCart, { body: { items: now.current.lines, ...at } });
        if (r.missing.length) await save({ lines: now.current.lines.filter((l) => !r.missing.includes(l.variantId)) });
        return r;
      },
      async add(variantId, qty) {
        if (!guest) { setN((await store.call(E.addToCart, { body: { variantId, qty } })).count); return; }
        const { lines } = now.current, old = lines.find((l) => l.variantId === variantId);
        if (!old && lines.length >= GUEST_LINES) throw "cart_full";
        await save({ lines: old ? lines.map((l) => (l === old ? { ...l, qty: Math.min(99, l.qty + qty) } : l)) : [...lines, { variantId, qty }] });
      },
      async put(variantId, qty) {
        if (!guest) { setN((await store.call(E.setCartItem, { params: { variantId }, body: { qty } })).count); return; }
        await save({ lines: qty ? now.current.lines.map((l) => (l.variantId === variantId ? { variantId, qty } : l)) : now.current.lines.filter((l) => l.variantId !== variantId) });
      },
      saveContact(contact) { void save({ contact }).catch(() => {}); },
      keepKey: (k) => save({ keys: [k, ...now.current.keys.filter((x) => x !== k)].slice(0, GUEST_KEYS) }),
      dropKey(k) { void save({ keys: now.current.keys.filter((x) => x !== k) }).catch(() => {}); },
      async guestOrders() { return now.current.keys.length ? (await store.call(E.guestOrders, { body: { keys: now.current.keys } })).items : []; },
    };
  }, [id, waiting, local, n, save]);
  // لا تُرسم الشاشات قبل قراءة السلة المحفوظة، فلا تظهر فارغة لحظة
  return <C.Provider value={v}>{ready && !booted ? null : children}</C.Provider>;
}
