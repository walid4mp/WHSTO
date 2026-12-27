import { useRef, useState, type ReactNode } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { discountOf, endpoints as E, formatMoney, StoreApiError, type CouponTerms, type GuestContact, type PaymentMethod } from "@whsto/store-api";
import { couponWorth, days, join, options, phoneOf, pick, type Contact } from "@whsto/store-shared";
import { AddressForm } from "../AddressForm";
import { store } from "../lib/api";
import { useCart } from "../lib/cart";
import { useT } from "../lib/i18n";
import { useDz, usePlace } from "../lib/place";
import { countries, countryName, useAction, useLoad } from "../lib/util";
import { CommunePick } from "../Places";
import { ErrorNote, Icon, Input, Load, onSubmit, Select, Submit, useTitle, useToast } from "../ui";

type To = { country: string; commune: number | null; city: string };
export default function Checkout() {
  const { t } = useT(), { guest } = useCart(); useTitle(t("checkout.title"));
  return <div className="wrap narrow"><h1>{t("checkout.title")}</h1>{guest ? <Guest /> : <Member />}</div>;
}
function Member() {
  const { t, lang } = useT(), l = useLoad("addr", () => store.call(E.addresses, {})), [picked, pick_] = useState(""), [adding, setAdding] = useState(false);
  return <Load of={l}>{({ items: list }) => { const a = list.find((x) => x.id === picked) ?? list[0]; return a ? <><Steps to={a} ok addressId={a.id} head={<section className="panel"><h2>{t("checkout.address")}</h2>
      <fieldset className="choices"><legend className="sr">{t("checkout.address")}</legend>{list.map((x) => <label key={x.id}><input type="radio" name="address" checked={x.id === a.id} onChange={() => pick_(x.id)} /><span><b>{x.label ?? x.recipient}</b><small>{join([x.label && x.recipient, x.line1, x.city, x.region, x.country !== "DZ" && countryName(x.country, lang)], lang)}</small></span></label>)}</fieldset>
      <button type="button" className="link" onClick={() => setAdding(true)}>{t("account.add_address")}</button></section>} />{adding && <AddressForm dialog close={() => setAdding(false)} done={l.reload} added={pick_} />}</>
    : <><p className="note">{t("checkout.first_address")}</p><div className="form"><AddressForm close={() => {}} done={l.reload} /></div></>; }}</Load>;
}
/** بلا حساب: الاسم والهاتف والبلدية. تُحفظ في المتصفح للمرة القادمة */
function Guest() {
  const { t, lang } = useT(), { contact, saveContact } = useCart(), { place } = usePlace(), dz_ = useDz(), [f, set] = useState<Contact>(() => ({ ...contact, commune: contact.commune ?? (contact.country === "DZ" ? place?.commune ?? null : null) })), dz = f.country === "DZ", phone = phoneOf(f.country, f.phone);
  const ok = !!f.recipient.trim() && /^\+[1-9]\d{6,14}$/.test(phone) && (dz ? !!f.commune : !!f.city.trim()), put = (p: Partial<Contact>) => { const n = { ...f, ...p }; set(n); saveContact(n); };
  return <Steps to={{ country: f.country, commune: dz ? f.commune : null, city: dz ? dz_?.communeLabel(f.commune, lang) ?? "" : f.city }} ok={ok} contact={{ recipient: f.recipient.trim(), phone, country: f.country, commune: dz ? f.commune : null, city: dz ? null : f.city.trim() || null, line1: f.line1.trim() || null }}
    head={<section className="panel form"><h2>{t("guest.title")}</h2><p className="dim">{t("guest.lead")} <Link to={`/login?next=${encodeURIComponent("/checkout")}`}>{t("guest.have")}</Link></p>
      <div className="two"><Input label={t("addr.recipient")} autoComplete="name" maxLength={100} value={f.recipient} onText={(recipient) => put({ recipient })} /><Input label={t("addr.phone")} hint={t("addr.phone_hint")} type="tel" dir="ltr" autoComplete="tel" maxLength={24} value={f.phone} onText={(v) => put({ phone: v })} /></div>
      <Select label={t("addr.country")} value={f.country} onText={(country) => put({ country })}>{countries(lang).map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}</Select>
      {dz ? <CommunePick value={f.commune} onPick={(p) => put({ commune: p?.commune ?? null })} /> : <Input label={t("addr.city")} maxLength={100} value={f.city} onText={(city) => put({ city })} />}
      <Input label={t("guest.line1")} optional autoComplete="address-line1" maxLength={200} value={f.line1} onText={(line1) => put({ line1 })} /></section>} />;
}
/** المتاجر وتوصيلها والدفع. addressId لصاحب الحساب، وcontact لمن يشتري بلا حساب */
function Steps({ to, ok, head, addressId, contact }: { to: To; /** اكتمل العنوان */ ok: boolean; head: ReactNode; addressId?: string; contact?: GuestContact }) {
  const { t, lang } = useT(), nav = useNavigate(), toast = useToast(), cart = useCart(), only = useSearchParams()[0].get("store"), [rate, setRate] = useState<Record<string, string>>({}), [note, setNote] = useState<Record<string, string>>({}), [how, setHow] = useState<Record<string, PaymentMethod>>({}), [coupons, setCoupons] = useState<Record<string, CouponTerms | undefined>>({});
  const known = to.country !== "DZ" || !!to.commune, l = useLoad(`co${to.country}${to.commune}`, () => cart.load(known ? { country: to.country, commune: to.commune ?? undefined } : {}));
  const key = useRef(crypto.randomUUID()); // لكل شراء: إعادة المحاولة بعد انقطاع لا تكرر الطلب
  const stores = l.data?.cart.stores.filter((s) => !only || s.store.id === only).map((s) => { const r = s.rates?.find((x) => x.id === rate[s.store.id]) ?? s.rates?.find((x) => x.kind !== "pickup") ?? s.rates?.[0]; const c = coupons[s.store.id], off = c ? discountOf(c, s.subtotal.amount, s.subtotal.currency) : 0; return { ...s, rate: r, off, total: s.subtotal.amount - off + (r?.price.amount ?? 0), pay: s.online ? how[s.store.id] ?? "cod" as const : "cod" as const, ok: !!r && s.items.every((i) => i.state === "ok") }; }) ?? [];
  const ready = stores.filter((s) => s.ok), sums = new Map<string, number>();
  for (const s of ready) sums.set(s.subtotal.currency, (sums.get(s.subtotal.currency) ?? 0) + s.total);
  const go = useAction(async () => {
    try {
      if (contact) {
        // المفتاح يُحفظ قبل الإرسال: لو انقطع الاتصال بعد وصول الطلب يبقى الطلب ظاهراً لصاحبه
        cart.keepKey(key.current);
        const r = await store.call(E.guestCheckout, { body: { key: key.current, contact, items: ready.flatMap((s) => s.items.map((i) => ({ variantId: i.variantId, qty: i.qty }))), stores: ready.map((s) => ({ storeId: s.store.id, rateId: s.rate!.id, total: s.total, note: note[s.store.id]?.trim() || undefined, coupon: s.off ? coupons[s.store.id]!.code : undefined })) } }).catch((e: unknown) => { if (e instanceof StoreApiError && e.status >= 400 && e.status < 500) cart.dropKey(key.current); throw e; });
        for (const s of ready) for (const i of s.items) await cart.put(i.variantId, 0);
        toast(t(r.orders.length > 1 ? "checkout.done_many" : "checkout.done")); return nav(r.orders.length === 1 ? `/orders/${r.orders[0].id}` : "/orders", { replace: true });
      }
      const r = await store.call(E.checkout, { body: { checkoutId: key.current, addressId: addressId!, stores: ready.map((s) => ({ storeId: s.store.id, rateId: s.rate!.id, total: s.total, note: note[s.store.id]?.trim() || undefined, coupon: s.off ? coupons[s.store.id]!.code : undefined, payment: s.pay })) } });
      void cart.load().catch(() => {});
 const cards = ready.filter((s) => s.pay === "online").length, [first] = r.orders;
      if (cards && r.orders.length === 1) {
        // الطلب محفوظ: إن تعذّر فتح صفحة الدفع يجد الزبون زر الدفع في صفحة طلبه
        const url = await store.call(E.payOrder, { params: { id: first.id }, body: { locale: lang } }).then((x) => x.url, () => null);
        if (url) return void location.assign(url);
        return nav(`/orders/${first.id}`, { replace: true });
      }
      toast(t(cards ? "pay.many" : r.orders.length > 1 ? "checkout.done_many" : "checkout.done")); nav(r.orders.length === 1 ? `/orders/${r.orders[0].id}` : "/orders", { replace: true });
    } catch (e) {
      if (e instanceof StoreApiError && e.code === "cart_changed") await l.reload();
      // قسيمة رفضها الخادم تُزال كي يرى الزبون المجموع الحقيقي قبل أن يؤكد
      if (e instanceof StoreApiError && e.code.startsWith("coupon_")) { const at = (e.details as { storeId?: string } | undefined)?.storeId; setCoupons((p) => (at ? { ...p, [at]: undefined } : {})); }
      throw e;
    } // يعرض الأسعار الجديدة ليؤكدها
  });
  return <form className="checkout" onSubmit={onSubmit(go.run)}>
    {head}
    <Load of={l}>{() => stores.length ? <>{stores.map((s) => <section key={s.store.id} className="panel"><h2>{s.store.name}</h2>
      <ul className="brief">{s.items.map((i) => <li key={i.variantId} className={i.state === "ok" ? "" : "out"}><span>{join([pick(i.title, lang), options(i.options)], lang)} <bdi dir="ltr">× {i.qty}</bdi></span><span>{i.state === "ok" ? formatMoney({ ...i.price, amount: i.price.amount * i.qty }, lang) : i.state === "gone" ? t("cart.gone") : t("cart.short", { n: i.available ?? 0 })}</span></li>)}</ul>
      {s.items.some((i) => i.state !== "ok") ? <p className="note bad">{t("checkout.skipped_changed")} <Link to="/cart">{t("cart.view")}</Link></p>
        : !known ? <p className="dim">{t("cart.ship_later")}</p> : !s.rate ? <p className="note bad">{t("checkout.no_rate", { store: s.store.name, country: to.commune ? to.city : countryName(to.country, lang) })}</p>
        : <><fieldset className="choices"><legend>{t("checkout.delivery")}</legend>{s.rates!.map((r) => <label key={r.id}><input type="radio" name={s.store.id} checked={r.id === s.rate!.id} onChange={() => setRate({ ...rate, [s.store.id]: r.id })} /><span><b>{r.name}</b><small>{join([r.name !== t(`ship.kind.${r.kind}`) && t(`ship.kind.${r.kind}`), days(t, r)], lang)}</small></span><span>{r.price.amount ? formatMoney(r.price, lang) : t("cart.free")}</span></label>)}</fieldset>
          {s.online && <fieldset className="choices"><legend>{t("order.payment")}</legend>{(["cod", "online"] as const).map((k) => <label key={k}><input type="radio" name={`pay${s.store.id}`} checked={s.pay === k} onChange={() => setHow({ ...how, [s.store.id]: k })} /><span><b>{t(`pay.${k}`)}</b><small>{t(k === "online" && s.online === "test" ? "pay.test_hint" : `pay.${k}_hint`)}</small></span></label>)}</fieldset>}
          <Input label={t("checkout.note")} optional maxLength={500} value={note[s.store.id] ?? ""} onText={(v) => setNote({ ...note, [s.store.id]: v })} />
          <Coupon storeId={s.store.id} value={coupons[s.store.id]} below={!s.off} onChange={(c) => setCoupons((p) => ({ ...p, [s.store.id]: c }))} />
          <dl className="sums">{s.off > 0 && <><dt>{t("coupon.discount")}</dt><dd className="yes"><bdi>-{formatMoney({ ...s.subtotal, amount: s.off }, lang)}</bdi></dd></>}<dt>{t("cart.total")}</dt><dd><b>{formatMoney({ ...s.subtotal, amount: s.total }, lang)}</b></dd></dl></>}</section>)}
      {ready.every((s) => !s.online) && <p className="panel fact"><Icon name="cash" />{t("checkout.cod")}</p>}
      <ErrorNote error={go.error} />
      <div className="savebar"><Submit busy={go.busy} disabled={!ready.length || !ok}>{t(ready.length === 1 && ready[0].pay === "online" ? "pay.now" : "checkout.confirm")}</Submit>{!!sums.size && <span>{t("cart.total")}: <b>{[...sums].map(([currency, amount]) => formatMoney({ amount, currency }, lang)).join(" + ")}</b></span>}{!ok && <small>{t("guest.missing")}</small>}</div></>
      : <div className="empty"><p>{t("cart.empty")}</p><Link className="btn" to="/">{t("c.go_market")}</Link></div>}</Load>
  </form>;
}
/** الخصم المعروض محسوب هنا بشروط القسيمة، والخادم يعيد حسابه عند الشراء */
function Coupon({ storeId, value, below, onChange }: { storeId: string; value?: CouponTerms; /** المجموع لا يبلغ حدها */ below: boolean; onChange(c?: CouponTerms): void }) {
  const { t, lang } = useT(), [open, setOpen] = useState(false), [code, setCode] = useState("");
  const go = useAction(async () => { if (code.trim()) { onChange((await store.call(E.checkCoupon, { body: { storeId, code } })).coupon); setCode(""); } });
  if (value) return <div className="coupon on"><Icon name="tag" /><span><b><bdi dir="ltr">{value.code}</bdi></b> {couponWorth(t, value, lang)}{below && <small>{t("coupon.below", { v: formatMoney(value.min, lang) })}</small>}</span><button type="button" className="round" aria-label={t("coupon.remove")} title={t("coupon.remove")} onClick={() => onChange()}><Icon name="x" /></button></div>;
  if (!open) return <button type="button" className="link" onClick={() => setOpen(true)}>{t("coupon.have")}</button>;
  return <div><div className="coupon"><input aria-label={t("coupon.code")} placeholder={t("coupon.code")} autoFocus autoCapitalize="characters" autoComplete="off" maxLength={40} value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void go.run(); } }} /><button type="button" className="btn" disabled={go.busy || !code.trim()} aria-busy={go.busy} onClick={() => void go.run()}>{t("coupon.apply")}</button></div><ErrorNote error={go.error} /></div>;
}
