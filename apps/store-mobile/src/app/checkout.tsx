import { CouponBox } from "../components/coupons";
import { randomUUID } from "expo-crypto";
import { router, useLocalSearchParams } from "expo-router";
import { useState, type ReactNode } from "react";
import { Linking, Pressable, View } from "react-native";
import { discountOf, endpoints as E, formatMoney, StoreApiError, type CouponTerms, type GuestContact, type PaymentMethod } from "@whsto/store-api";
import { days, join, options, phoneOf, pick, type Contact } from "@whsto/store-shared";
import { communeLabel } from "@whsto/store-shared/place";
import { CommunePick } from "../components/places";
import { AddressForm, Gate, Unverified } from "../components/shop";
import { Btn, Card, Check, Empty, ErrorNote, Field, H, Icon, LinkTxt, Load, Note, Screen, Select, Sum, Txt, useOptions, useToast } from "../components/ui";
import { store } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useCart } from "../lib/cart";
import { useAction, useLoad } from "../lib/hooks";
import { countries, countryName, useT } from "../lib/i18n";
import { usePlace } from "../lib/place";
import { useC } from "../lib/theme";

export default function Checkout() {
  const { t } = useT(), { me } = useAuth(), { guest } = useCart();
  return me ? <Ask key={me.id} /> : guest ? <Guest /> : <Screen title={t("checkout.title")}><Gate>{null}</Gate></Screen>;
}
/** بلا حساب: الاسم والهاتف والبلدية. تُحفظ على الهاتف للمرة القادمة */
function Guest() {
  const { t, lang } = useT(), { contact, saveContact } = useCart(), { place } = usePlace(), [f, set] = useState<Contact>(() => ({ ...contact, commune: contact.commune ?? (contact.country === "DZ" ? place?.commune ?? null : null) })), list = useOptions(() => countries(lang), lang), dz = f.country === "DZ", phone = phoneOf(f.country, f.phone);
  const ok = !!f.recipient.trim() && /^\+[1-9]\d{6,14}$/.test(phone) && (dz ? !!f.commune : !!f.city.trim()), put = (p: Partial<Contact>) => { const n = { ...f, ...p }; set(n); saveContact(n); };
  return <Steps to={{ country: f.country, commune: dz ? f.commune : null, city: dz ? communeLabel(f.commune, lang) : f.city }} ok={ok} contact={{ recipient: f.recipient.trim(), phone, country: f.country, commune: dz ? f.commune : null, city: dz ? null : f.city.trim() || null, line1: f.line1.trim() || null }}
    head={<Card><H size={18}>{t("guest.title")}</H><Txt size={15} dim>{t("guest.lead")}</Txt><Field label={t("addr.recipient")} autoComplete="name" maxLength={100} value={f.recipient} onChangeText={(recipient) => put({ recipient })} /><Field label={t("addr.phone")} hint={t("addr.phone_hint")} ltr keyboardType="phone-pad" autoComplete="tel" maxLength={24} value={f.phone} onChangeText={(v) => put({ phone: v })} />
      <Select label={t("addr.country")} value={f.country} onChange={(country) => put({ country })} options={list} />{dz ? <CommunePick value={f.commune} onPick={(p) => put({ commune: p?.commune ?? null })} /> : <Field label={t("addr.city")} maxLength={100} value={f.city} onChangeText={(city) => put({ city })} />}<Field label={t("guest.line1")} optional autoComplete="address-line1" maxLength={200} value={f.line1} onChangeText={(line1) => put({ line1 })} />
      <LinkTxt onPress={() => router.push({ pathname: "/login", params: { next: "/checkout" } })}>{t("guest.have")}</LinkTxt></Card>} />;
}
function Ask() {
  const { t, lang } = useT(), l = useLoad("addr", () => store.call(E.addresses, {})), [adding, setAdding] = useState(false), [picked, setPicked] = useState("");
  const form = adding && <AddressForm close={() => setAdding(false)} done={async (id) => { setPicked(id); await l.reload(); }} />;
  const list = l.data?.items ?? [], a = list.find((x) => x.id === picked) ?? list[0];
  if (a) return <><Steps to={a} ok addressId={a.id} head={<><Unverified /><Card style={{ gap: 8 }}><H size={18}>{t("checkout.address")}</H>{list.map((x) => <Choice key={x.id} on={x.id === a.id} press={() => setPicked(x.id)} title={x.label ?? x.recipient} sub={join([x.label && x.recipient, x.line1, x.city, x.region, x.country !== "DZ" && countryName(x.country, lang)], lang)} />)}<LinkTxt onPress={() => setAdding(true)}>{t("account.add_address")}</LinkTxt></Card></>} />{form}</>;
  return <Screen title={t("checkout.title")}><Load of={l}>{() => <Empty text={t("checkout.first_address")} action={t("account.add_address")} onAction={() => setAdding(true)} />}</Load>{form}</Screen>;
}
function Choice({ on, title, sub, end, press }: { on: boolean; title: string; sub?: string; end?: string; press(): void }) {
  const c = useC();
  return <Pressable accessible={false} onPress={press} style={{ borderWidth: on ? 2 : 1.5, borderColor: on ? c.main : c.line, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8, flexDirection: "row", alignItems: "center", gap: 8 }}><View style={{ flex: 1 }}><Check radio checked={on} onChange={press} label={<><Txt w={700}>{title}</Txt>{!!sub && <Txt size={14} dim>{sub}</Txt>}</>} /></View>{end && <Txt>{end}</Txt>}</Pressable>;
}
type To = { country: string; commune: number | null; city: string };
/** المتاجر وتوصيلها والدفع. addressId لصاحب الحساب، وcontact لمن يشتري بلا حساب */
function Steps({ to, ok, head, addressId, contact }: { to: To; /** اكتمل العنوان */ ok: boolean; head: ReactNode; addressId?: string; contact?: GuestContact }) {
  const { t, lang } = useT(), toast = useToast(), cart = useCart(), { store: only } = useLocalSearchParams<{ store?: string }>(), [rate, setRate] = useState<Record<string, string>>({}), [note, setNote] = useState<Record<string, string>>({}), [how, setHow] = useState<Record<string, PaymentMethod>>({}), [coupons, setCoupons] = useState<Record<string, CouponTerms | undefined>>({});
  const [checkoutId] = useState(() => randomUUID()), known = to.country !== "DZ" || !!to.commune; // لكل شراء: إعادة المحاولة بعد انقطاع لا تكرر الطلب
  const l = useLoad(`${to.country}${to.commune}`, () => cart.load(known ? { country: to.country, commune: to.commune ?? undefined } : {}), true);
  const stores = l.data?.cart.stores.filter((s) => !only || s.store.id === only).map((s) => { const r = s.rates?.find((x) => x.id === rate[s.store.id]) ?? s.rates?.find((x) => x.kind !== "pickup") ?? s.rates?.[0]; const c = coupons[s.store.id], off = c ? discountOf(c, s.subtotal.amount, s.subtotal.currency) : 0; return { ...s, rate: r, off, total: s.subtotal.amount - off + (r?.price.amount ?? 0), pay: s.online ? how[s.store.id] ?? "cod" as const : "cod" as const, ok: !!r && s.items.every((i) => i.state === "ok") }; }) ?? [], ready = stores.filter((s) => s.ok), sums = new Map<string, number>();
  for (const s of ready) sums.set(s.subtotal.currency, (sums.get(s.subtotal.currency) ?? 0) + s.total);
  const go = useAction(async () => {
    try {
      if (contact) {
        // المفتاح يُحفظ قبل الإرسال: لو انقطع الاتصال بعد وصول الطلب يبقى الطلب ظاهراً لصاحبه
        await cart.keepKey(checkoutId);
        const r = await store.call(E.guestCheckout, { body: { key: checkoutId, contact, items: ready.flatMap((s) => s.items.map((i) => ({ variantId: i.variantId, qty: i.qty }))), stores: ready.map((s) => ({ storeId: s.store.id, rateId: s.rate!.id, total: s.total, note: note[s.store.id]?.trim() || undefined, coupon: s.off ? coupons[s.store.id]!.code : undefined })) } }).catch((e: unknown) => { if (e instanceof StoreApiError && e.status >= 400 && e.status < 500) cart.dropKey(checkoutId); throw e; });
        for (const s of ready) for (const i of s.items) await cart.put(i.variantId, 0);
        toast(t(r.orders.length > 1 ? "checkout.done_many" : "checkout.done")); router.dismissTo("/orders"); if (r.orders.length === 1) router.push(`/orders/${r.orders[0].id}`);
        return;
      }
      const r = await store.call(E.checkout, { body: { checkoutId, addressId: addressId!, stores: ready.map((s) => ({ storeId: s.store.id, rateId: s.rate!.id, total: s.total, note: note[s.store.id]?.trim() || undefined, coupon: s.off ? coupons[s.store.id]!.code : undefined, payment: s.pay })) } }), cards = ready.filter((s) => s.pay === "online").length;
      void cart.load().catch(() => {});
      // الطلب محفوظ: إن تعذّر فتح صفحة الدفع يجد الزبون زر الدفع في صفحة طلبه
      if (cards && r.orders.length === 1) { const url = await store.call(E.payOrder, { params: { id: r.orders[0].id }, body: { locale: lang } }).then((x) => x.url, () => null); if (url) void Linking.openURL(url).catch(() => {}); }
      else toast(t(cards ? "pay.many" : r.orders.length > 1 ? "checkout.done_many" : "checkout.done"));
      router.dismissTo("/orders"); if (r.orders.length === 1) router.push(`/orders/${r.orders[0].id}`);
    } catch (e) {
      if (e instanceof StoreApiError && e.code === "cart_changed") await l.reload();
      // قسيمة رفضها الخادم تُزال كي يرى الزبون المجموع الحقيقي قبل أن يؤكد
      if (e instanceof StoreApiError && e.code.startsWith("coupon_")) { const at = (e.details as { storeId?: string } | undefined)?.storeId; setCoupons((p) => (at ? { ...p, [at]: undefined } : {})); }
      throw e;
    } // يعرض الأسعار الجديدة ليؤكدها
  });
  return <Screen page title={t("checkout.title")} of={l} foot={!!stores.length && <><ErrorNote error={go.error} />{!!sums.size && <Sum bold k={t("cart.total")} v={[...sums].map(([currency, amount]) => formatMoney({ amount, currency }, lang)).join(" + ")} />}{!ok && <Txt size={14} dim center>{t("guest.missing")}</Txt>}<Btn kind="main" title={t(ready.length === 1 && ready[0].pay === "online" ? "pay.now" : "checkout.confirm")} busy={go.busy} disabled={!ready.length || !ok} onPress={() => void go.run()} /></>}>
    {head}
    <Load of={l}>{() => stores.length ? <>{stores.map((s) => <Card key={s.store.id}><View style={{ flexDirection: "row", gap: 6, alignItems: "center" }}><Icon name="shop" size={20} /><H size={18}>{s.store.name}</H></View>{s.items.map((i) => <Sum key={i.variantId} k={`${join([pick(i.title, lang), options(i.options)], lang)} \u2066× ${i.qty}\u2069`} v={i.state === "ok" ? formatMoney({ ...i.price, amount: i.price.amount * i.qty }, lang) : i.state === "gone" ? t("cart.gone") : t("cart.short", { n: i.available ?? 0 })} />)}
        {s.items.some((i) => i.state !== "ok") ? <Note bad>{t("checkout.skipped_changed")}</Note> : !known ? <Txt dim>{t("cart.ship_later")}</Txt> : !s.rate ? <Note bad>{t("checkout.no_rate", { store: s.store.name, country: to.commune ? to.city : countryName(to.country, lang) })}</Note>
          : <><Txt w={500}>{t("checkout.delivery")}</Txt>{s.rates!.map((r) => <Choice key={r.id} on={r.id === s.rate!.id} press={() => setRate({ ...rate, [s.store.id]: r.id })} title={r.name} sub={join([r.name !== t(`ship.kind.${r.kind}`) && t(`ship.kind.${r.kind}`), days(t, r)], lang)} end={r.price.amount ? formatMoney(r.price, lang) : t("cart.free")} />)}
            {s.online && <><Txt w={500}>{t("order.payment")}</Txt>{(["cod", "online"] as const).map((k) => <Choice key={k} on={s.pay === k} press={() => setHow({ ...how, [s.store.id]: k })} title={t(`pay.${k}`)} sub={t(k === "online" && s.online === "test" ? "pay.test_hint" : `pay.${k}_hint`)} />)}</>}
            <Field label={t("checkout.note")} optional maxLength={500} value={note[s.store.id] ?? ""} onChangeText={(v) => setNote({ ...note, [s.store.id]: v })} /><CouponBox storeId={s.store.id} value={coupons[s.store.id]} below={!s.off} onChange={(x) => setCoupons((p) => ({ ...p, [s.store.id]: x }))} />{s.off > 0 && <Sum k={t("coupon.discount")} v={`\u2068-${formatMoney({ ...s.subtotal, amount: s.off }, lang)}\u2069`} />}<Sum bold k={t("cart.total")} v={formatMoney({ ...s.subtotal, amount: s.total }, lang)} /></>}</Card>)}
      {ready.every((s) => !s.online) && <Card style={{ flexDirection: "row", alignItems: "center" }}><Icon name="cash" /><Txt style={{ flex: 1 }}>{t("checkout.cod")}</Txt></Card>}</> : <Empty text={t("cart.empty")} action={t("c.go_market")} onAction={() => router.dismissTo("/")} />}</Load></Screen>;
}
