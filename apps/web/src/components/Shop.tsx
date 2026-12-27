import { useEffect, useState, type AnchorHTMLAttributes, type ReactNode } from "react";
import { hasShopLink, shopCard, shopLink, shopText, type ShopProduct, type ShopStore } from "@whsto/i18n";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useI18n } from "../lib/i18n";
import { Icon } from "./Icon";
import "../styles/shop.css";

/** وصل WHSTO SOCIAL بالمتجر. إن كان المتجر متوقفاً في الخادم لا يظهر شيء */
let url: string | null | undefined, asking: Promise<void> | null = null;
const ask = () => (asking ??= api<{ webUrl: string }>("/store/config").then((r) => { url = r.webUrl; }, () => { asking = null; }));
export function useShopUrl(on = true) {
  const [v, set] = useState(url);
  useEffect(() => { let live = true; if (on && !url) void ask().then(() => live && set(url)); return () => { live = false; }; }, [on]);
  return v ?? null;
}
/** يفتح المتجر في نافذة جديدة ومعه رمز دخول لمرة واحدة، فلا يسجل المستخدم دخوله من جديد */
async function openShop(href: string, signedIn: boolean) {
  const w = window.open("", "_blank"); // قبل الانتظار: المتصفح يمنع النوافذ بعده
  if (w) w.opener = null;
  const code = signedIn ? await api<{ code: string }>("/store/me/handoff", { method: "POST", body: {} }).then((r) => r.code, () => null) : null, to = href + (code ? `#wh=${code}` : "");
  if (w) w.location.replace(to); else location.assign(to);
}
export function ShopLink({ to, children, ...a }: { to: string; children: ReactNode } & AnchorHTMLAttributes<HTMLAnchorElement>) {
  const { user } = useAuth();
  return <a target="_blank" rel="noopener noreferrer" {...a} href={to} onClick={(e) => { e.stopPropagation(); a.onClick?.(e); if (e.ctrlKey || e.metaKey || e.shiftKey) return; e.preventDefault(); void openShop(to, !!user); }}>{children}</a>;
}
/** بند «المتجر» في القائمة الجانبية وقائمة «المزيد» */
export function ShopNav({ className, onOpen }: { className: string; onOpen?: () => void }) {
  const { locale } = useI18n(), u = useShopUrl();
  return u ? <ShopLink to={`${u}/`} className={className} data-testid="nav-store" onClick={onOpen}><Icon name="store" /><span>{shopText(locale, "store")}</span></ShopLink> : null;
}
/** زر «زيارة المتجر» في الملف الشخصي */
export function ProfileShops({ userId }: { userId: string }) {
  const { locale } = useI18n(), u = useShopUrl(), [items, set] = useState<ShopStore[]>([]);
  useEffect(() => { let live = true; set([]); if (u) api<{ items: ShopStore[] }>(`/store/owners/${userId}/stores`).then((r) => live && set(r.items), () => {}); return () => { live = false; }; }, [u, userId]);
  return items.length ? <div className="shop-links" data-testid="profile-stores">{items.map((s) => <ShopLink key={s.id} to={`${u}/s/${s.slug}`} className="shop-link">
    {s.logoUrl ? <img src={s.logoUrl} alt="" loading="lazy" /> : <span className="shop-ic"><Icon name="store" size={20} /></span>}<b className="ellipsis" dir="auto">{s.name}</b><span className="shop-go">{shopText(locale, "visit")}</span></ShopLink>)}</div> : null;
}

const cards = new Map<string, Promise<ShopProduct | null>>();
const load = (id: string) => { let c = cards.get(id); if (!c) { c = api<{ product: ShopProduct }>(`/store/products/${id}`).then((r) => r.product, (e) => { if (e?.status !== 404) cards.delete(id); return null; }); cards.set(id, c); } return c; };
/** رابط منتج من المتجر داخل المنشور يظهر بطاقة بصورته وسعره الحالي بدل الرابط */
export function WithProduct({ text, children }: { text: string; children: (text: string) => ReactNode }) {
  const has = hasShopLink(text), u = useShopUrl(has), l = has ? shopLink(text, u) : null;
  return l ? <>{l.text && children(l.text)}<ProductCard id={l.id} url={l.url} /></> : <>{children(text)}</>;
}
function ProductCard({ id, url }: { id: string; url: string }) {
  const { locale } = useI18n(), [p, set] = useState<ShopProduct | null>();
  useEffect(() => { let live = true; void load(id).then((x) => live && set(x)); return () => { live = false; }; }, [id]);
  if (p === undefined) return <div className="shop-card wait" aria-hidden="true" />;
  if (!p) return <a className="shop-card none" href={url} target="_blank" rel="noopener noreferrer nofollow ugc"><Icon name="store" size={20} />{shopText(locale, "gone")}</a>;
  const c = shopCard(p, locale);
  return <ShopLink to={url} className="shop-card" data-testid="shop-card">{c.image && <img src={c.image} alt="" loading="lazy" />}<span className="shop-info"><b dir="auto">{c.title}</b>
    <span className="shop-price">{c.price}{c.was && <s>{c.was}</s>}{c.out && <em>{shopText(locale, "out")}</em>}</span><small dir="auto">{shopText(locale, "from", { store: c.store })}</small><span className="shop-go">{shopText(locale, "view")}</span></span></ShopLink>;
}
