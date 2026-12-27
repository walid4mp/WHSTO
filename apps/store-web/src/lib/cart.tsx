import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { endpoints as E, StoreApiError, type Cart, type ShopperOrder } from "@whsto/store-api";
import { CONTACT, GUEST_KEYS, GUEST_LINES, packLines, readKeys, readLines, type Contact, type GuestLine } from "@whsto/store-shared";
import { useToast } from "../ui";
import { store } from "./api";
import { useAuth } from "./auth";
import { useT } from "./i18n";

const K = { lines: "whsto.store.cart", keys: "whsto.store.guest", contact: "whsto.store.contact" };
type Local = { lines: GuestLine[]; /** مفتاح لكل شراء بلا حساب: به وحده يُفتح الطلب */ keys: string[]; contact: Contact };
type At = { country?: string; commune?: number };
type Api = {
  count: number; /** يتسوق بلا حساب */ guest: boolean; keys: string[]; contact: Contact;
  load(at?: At): Promise<{ cart: Cart }>; add(variantId: string, qty: number): Promise<void>; put(variantId: string, qty: number): Promise<void>;
  saveContact(c: Contact): void; keepKey(k: string): void; dropKey(k: string): void; guestOrders(): Promise<(ShopperOrder & { key: string })[]>;
};
const C = createContext<Api>(null!);
export const useCart = () => useContext(C);
const get = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const read = (): Local => { let contact = CONTACT; try { contact = { ...CONTACT, ...(JSON.parse(get(K.contact) ?? "{}") as Partial<Contact>) }; } catch { /* محفوظ تالف */ } return { lines: readLines(get(K.lines)), keys: readKeys(get(K.keys)), contact }; };
/** سلة واحدة للصفحات: في الخادم لصاحب الحساب، وفي المتصفح لمن يتسوق بلا حساب. عند الدخول تنتقل السلة والطلبات إلى الحساب */
export function CartProvider({ children }: { children: ReactNode }) {
  const { me, loading } = useAuth(), { t } = useT(), toast = useToast(), id = me?.id, [n, setN] = useState(0), [local, show] = useState(read), now = useRef(local);
  const save = useCallback((p: Partial<Local>) => {
    now.current = { ...now.current, ...p }; show(now.current);
    try { if (p.lines) localStorage.setItem(K.lines, packLines(p.lines)); if (p.keys) localStorage.setItem(K.keys, p.keys.join(",")); if (p.contact) localStorage.setItem(K.contact, JSON.stringify(p.contact)); } catch { /* تخزين ممنوع: تبقى لهذه الزيارة */ }
  }, []);
  // تبويب آخر غيّر السلة
  useEffect(() => { const f = (e: StorageEvent) => { if (!e.key || Object.values(K).includes(e.key)) { now.current = read(); show(now.current); } }; window.addEventListener("storage", f); return () => window.removeEventListener("storage", f); }, []);
  useEffect(() => {
    if (!id) return;
    let on = true;
    void (async () => {
      if (now.current.keys.length) { const r = await store.call(E.claimOrders, { body: { keys: now.current.keys } }); save({ keys: [], contact: CONTACT }); if (on && r.claimed) toast(t("guest.claimed")); }
      for (const l of [...now.current.lines]) {
        if (!on) return;
        // صنف نفد أو من متجره: يُترك. انقطاع الشبكة: يبقى للمرة القادمة
        await store.call(E.addToCart, { body: l }).catch((e: unknown) => { if (!(e instanceof StoreApiError) || e.status === 0 || e.status >= 500) throw e; });
        save({ lines: now.current.lines.filter((x) => x.variantId !== l.variantId) });
      }
    })().catch(() => {}).then(() => store.call(E.cart, {})).then((r) => { if (on) setN(r.cart.count); }, () => {});
    return () => { on = false; };
  }, [id, save]);
  const v = useMemo<Api>(() => {
    const guest = !id;
    return {
      guest: guest && !loading, keys: local.keys, contact: local.contact, count: guest ? local.lines.length : n,
      async load(at = {}) {
        if (!guest) { const r = await store.call(E.cart, { query: at }); setN(r.cart.count); return r; }
        const r = await store.call(E.guestCart, { body: { items: now.current.lines, ...at } });
        if (r.missing.length) save({ lines: now.current.lines.filter((l) => !r.missing.includes(l.variantId)) });
        return r;
      },
      async add(variantId, qty) {
        if (!guest) { setN((await store.call(E.addToCart, { body: { variantId, qty } })).count); return; }
        const { lines } = now.current, old = lines.find((l) => l.variantId === variantId);
        if (!old && lines.length >= GUEST_LINES) throw "cart_full";
        save({ lines: old ? lines.map((l) => (l === old ? { ...l, qty: Math.min(99, l.qty + qty) } : l)) : [...lines, { variantId, qty }] });
      },
      async put(variantId, qty) {
        if (!guest) { setN((await store.call(E.setCartItem, { params: { variantId }, body: { qty } })).count); return; }
        save({ lines: qty ? now.current.lines.map((l) => (l.variantId === variantId ? { variantId, qty } : l)) : now.current.lines.filter((l) => l.variantId !== variantId) });
      },
      saveContact(contact) { save({ contact }); },
      keepKey(k) { save({ keys: [k, ...now.current.keys.filter((x) => x !== k)].slice(0, GUEST_KEYS) }); },
      dropKey(k) { save({ keys: now.current.keys.filter((x) => x !== k) }); },
      async guestOrders() { return now.current.keys.length ? (await store.call(E.guestOrders, { body: { keys: now.current.keys } })).items : []; },
    };
  }, [id, loading, local, n, save]);
  return <C.Provider value={v}>{children}</C.Provider>;
}
