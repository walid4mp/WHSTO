import { useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { endpoints as E, formatMoney, StoreApiError, type Address, type PaymentMethod } from "@whsto/store-api";
import { days, join, options, pick } from "@whsto/store-shared";
import { AddressForm } from "../AddressForm";
import { store } from "../lib/api";
import { useCart } from "../lib/cart";
import { useT } from "../lib/i18n";
import { countryName, useAction, useLoad } from "../lib/util";
import { ErrorNote, Input, Load, onSubmit, Submit, useTitle, useToast } from "../ui";

export default function Checkout() {
  const { t } = useT(), l = useLoad("addr", () => store.call(E.addresses, {})); useTitle(t("checkout.title"));
  return <div className="wrap narrow"><h1>{t("checkout.title")}</h1><Load of={l}>{(d) => d.items.length ? <Steps list={d.items} reload={l.reload} />
    : <><p className="note">{t("checkout.first_address")}</p><div className="form"><AddressForm close={() => {}} done={l.reload} /></div></>}</Load></div>;
}
function Steps({ list, reload }: { list: Address[]; reload(): Promise<void> }) {
  const { t, lang } = useT(), nav = useNavigate(), toast = useToast(), { setCount } = useCart();
  const [addressId, setAddress] = useState(list[0].id), [adding, setAdding] = useState(false), [rate, setRate] = useState<Record<string, string>>({}), [note, setNote] = useState<Record<string, string>>({}), [how, setHow] = useState<Record<string, PaymentMethod>>({});
  const a = list.find((x) => x.id === addressId) ?? list[0], l = useLoad(`co${a.country}${a.commune}${a.id}`, () => store.call(E.cart, { query: { country: a.country, commune: a.commune ?? undefined } }));
  const key = useRef(crypto.randomUUID()); // لكل شراء: إعادة المحاولة بعد انقطاع لا تكرر الطلب
  const stores = l.data?.cart.stores.map((s) => { const r = s.rates?.find((x) => x.id === rate[s.store.id]) ?? s.rates?.find((x) => x.kind !== "pickup") ?? s.rates?.[0]; return { ...s, rate: r, pay: s.online ? how[s.store.id] ?? "cod" as const : "cod" as const, ok: !!r && s.items.every((i) => i.state === "ok") }; }) ?? [];
  const ready = stores.filter((s) => s.ok), sums = new Map<string, number>();
  for (const s of ready) sums.set(s.subtotal.currency, (sums.get(s.subtotal.currency) ?? 0) + s.subtotal.amount + s.rate!.price.amount);
  const go = useAction(async () => {
    try {
      const r = await store.call(E.checkout, { body: { checkoutId: key.current, addressId: a.id, stores: ready.map((s) => ({ storeId: s.store.id, rateId: s.rate!.id, total: s.subtotal.amount + s.rate!.price.amount, note: note[s.store.id]?.trim() || undefined, payment: s.pay })) } });
      setCount(stores.filter((s) => !s.ok).reduce((n, s) => n + s.items.length, 0));
 const cards = ready.filter((s) => s.pay === "online").length, [first] = r.orders;
      if (cards && r.orders.length === 1) {
        // الطلب محفوظ: إن تعذّر فتح صفحة الدفع يجد الزبون زر الدفع في صفحة طلبه
        const url = await store.call(E.payOrder, { params: { id: first.id }, body: { locale: lang } }).then((x) => x.url, () => null);
        if (url) return void location.assign(url);
        return nav(`/orders/${first.id}`, { replace: true });
      }
      toast(t(cards ? "pay.many" : r.orders.length > 1 ? "checkout.done_many" : "checkout.done")); nav(r.orders.length === 1 ? `/orders/${r.orders[0].id}` : "/orders", { replace: true });
    } catch (e) { if (e instanceof StoreApiError && e.code === "cart_changed") await l.reload(); throw e; } // يعرض الأسعار الجديدة ليؤكدها
  });
  return <form className="checkout" onSubmit={onSubmit(go.run)}>
    <h2>{t("checkout.address")}</h2>
    <fieldset className="choices"><legend className="sr">{t("checkout.address")}</legend>{list.map((x) => <label key={x.id}><input type="radio" name="address" checked={x.id === a.id} onChange={() => setAddress(x.id)} /><span><b>{x.label ?? x.recipient}</b><small>{join([x.label && x.recipient, x.line1, x.city, x.region, x.country !== "DZ" && countryName(x.country, lang)], lang)}</small></span></label>)}</fieldset>
    <button type="button" className="link" onClick={() => setAdding(true)}>{t("account.add_address")}</button>
    <Load of={l}>{() => stores.length ? <>{stores.map((s) => <section key={s.store.id} className="parcel"><h2>{s.store.name}</h2>
      <ul className="brief">{s.items.map((i) => <li key={i.variantId} className={i.state === "ok" ? "" : "out"}><span>{join([pick(i.title, lang), options(i.options)], lang)} <bdi dir="ltr">× {i.qty}</bdi></span><span>{i.state === "ok" ? formatMoney({ ...i.price, amount: i.price.amount * i.qty }, lang) : i.state === "gone" ? t("cart.gone") : t("cart.short", { n: i.available ?? 0 })}</span></li>)}</ul>
      {s.items.some((i) => i.state !== "ok") ? <p className="note bad">{t("checkout.skipped_changed")} <Link to="/cart">{t("cart.view")}</Link></p>
        : !s.rate ? <p className="note bad">{t("checkout.no_rate", { store: s.store.name, country: a.commune ? a.city : countryName(a.country, lang) })}</p>
        : <><fieldset className="choices"><legend>{t("checkout.delivery")}</legend>{s.rates!.map((r) => <label key={r.id}><input type="radio" name={s.store.id} checked={r.id === s.rate!.id} onChange={() => setRate({ ...rate, [s.store.id]: r.id })} /><span><b>{r.name}</b><small>{join([r.name !== t(`ship.kind.${r.kind}`) && t(`ship.kind.${r.kind}`), days(t, r)], lang)}</small></span><span>{r.price.amount ? formatMoney(r.price, lang) : t("cart.free")}</span></label>)}</fieldset>
          {s.online && <fieldset className="choices"><legend>{t("order.payment")}</legend>{(["cod", "online"] as const).map((k) => <label key={k}><input type="radio" name={`pay${s.store.id}`} checked={s.pay === k} onChange={() => setHow({ ...how, [s.store.id]: k })} /><span><b>{t(`pay.${k}`)}</b><small>{t(k === "online" && s.online === "test" ? "pay.test_hint" : `pay.${k}_hint`)}</small></span></label>)}</fieldset>}
          <Input label={t("checkout.note")} optional maxLength={500} value={note[s.store.id] ?? ""} onText={(v) => setNote({ ...note, [s.store.id]: v })} />
          <dl className="sums"><dt>{t("cart.total")}</dt><dd><b>{formatMoney({ ...s.subtotal, amount: s.subtotal.amount + s.rate.price.amount }, lang)}</b></dd></dl></>}</section>)}
      {ready.every((s) => !s.online) && <><h2>{t("order.payment")}</h2><p>{t("checkout.cod")}</p></>}
      <ErrorNote error={go.error} />
      <div className="savebar"><Submit busy={go.busy} disabled={!ready.length}>{t(ready.length === 1 && ready[0].pay === "online" ? "pay.now" : "checkout.confirm")}</Submit>{!!sums.size && <span>{t("cart.total")}: <b>{[...sums].map(([currency, amount]) => formatMoney({ amount, currency }, lang)).join(" + ")}</b></span>}</div></>
      : <div className="empty"><p>{t("cart.empty")}</p><Link className="btn" to="/">{t("c.go_market")}</Link></div>}</Load>
    {adding && <AddressForm dialog close={() => setAdding(false)} done={reload} added={setAddress} />}
  </form>;
}
