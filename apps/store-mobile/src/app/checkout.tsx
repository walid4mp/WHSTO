import { randomUUID } from "expo-crypto";
import { router } from "expo-router";
import { useState } from "react";
import { Linking, Pressable, View } from "react-native";
import { endpoints as E, formatMoney, StoreApiError, type Address, type PaymentMethod } from "@whsto/store-api";
import { days, join, options, pick } from "@whsto/store-shared";
import { AddressForm, Gate, Unverified } from "../components/shop";
import { Btn, Check, Empty, ErrorNote, Field, H, LinkTxt, Load, Note, Screen, Sum, Txt, useToast } from "../components/ui";
import { store } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useAction, useLoad } from "../lib/hooks";
import { countryName, useT } from "../lib/i18n";
import { useC } from "../lib/theme";

export default function Checkout() {
  const { t } = useT(), { me } = useAuth();
  return me ? <Ask key={me.id} /> : <Screen title={t("checkout.title")}><Gate>{null}</Gate></Screen>;
}
function Ask() {
  const { t } = useT(), l = useLoad("addr", () => store.call(E.addresses, {})), [adding, setAdding] = useState(false), [picked, setPicked] = useState("");
  const form = adding && <AddressForm close={() => setAdding(false)} done={async (id) => { setPicked(id); await l.reload(); }} />;
  if (l.data?.items.length) return <><Steps list={l.data.items} picked={picked} pick={setPicked} add={() => setAdding(true)} />{form}</>;
  return <Screen title={t("checkout.title")}><Load of={l}>{() => <Empty text={t("checkout.first_address")} action={t("account.add_address")} onAction={() => setAdding(true)} />}</Load>{form}</Screen>;
}
function Choice({ on, title, sub, end, press }: { on: boolean; title: string; sub?: string; end?: string; press(): void }) {
  const c = useC();
  return <Pressable accessible={false} onPress={press} style={{ borderWidth: on ? 2 : 1.5, borderColor: on ? c.main : c.line, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8, flexDirection: "row", alignItems: "center", gap: 8 }}><View style={{ flex: 1 }}><Check radio checked={on} onChange={press} label={<><Txt w={700}>{title}</Txt>{!!sub && <Txt size={14} dim>{sub}</Txt>}</>} /></View>{end && <Txt>{end}</Txt>}</Pressable>;
}
function Steps({ list, picked, pick: choose, add }: { list: Address[]; picked: string; pick(id: string): void; add(): void }) {
  const { t, lang } = useT(), toast = useToast(), { setCount } = useAuth(), a = list.find((x) => x.id === picked) ?? list[0], [rate, setRate] = useState<Record<string, string>>({}), [note, setNote] = useState<Record<string, string>>({}), [how, setHow] = useState<Record<string, PaymentMethod>>({});
  const [checkoutId] = useState(() => randomUUID()); // لكل شراء: إعادة المحاولة بعد انقطاع لا تكرر الطلب
  const l = useLoad(`${a.id}${a.country}${a.commune}`, () => store.call(E.cart, { query: { country: a.country, commune: a.commune ?? undefined } }), true);
  const stores = l.data?.cart.stores.map((s) => { const r = s.rates?.find((x) => x.id === rate[s.store.id]) ?? s.rates?.find((x) => x.kind !== "pickup") ?? s.rates?.[0]; return { ...s, rate: r, pay: s.online ? how[s.store.id] ?? "cod" as const : "cod" as const, ok: !!r && s.items.every((i) => i.state === "ok") }; }) ?? [], ready = stores.filter((s) => s.ok), sums = new Map<string, number>();
  for (const s of ready) sums.set(s.subtotal.currency, (sums.get(s.subtotal.currency) ?? 0) + s.subtotal.amount + s.rate!.price.amount);
  const go = useAction(async () => {
    try {
      const r = await store.call(E.checkout, { body: { checkoutId, addressId: a.id, stores: ready.map((s) => ({ storeId: s.store.id, rateId: s.rate!.id, total: s.subtotal.amount + s.rate!.price.amount, note: note[s.store.id]?.trim() || undefined, payment: s.pay })) } }), cards = ready.filter((s) => s.pay === "online").length;
      setCount(stores.filter((s) => !s.ok).reduce((n, s) => n + s.items.length, 0)); 
      // الطلب محفوظ: إن تعذّر فتح صفحة الدفع يجد الزبون زر الدفع في صفحة طلبه
      if (cards && r.orders.length === 1) { const url = await store.call(E.payOrder, { params: { id: r.orders[0].id }, body: { locale: lang } }).then((x) => x.url, () => null); if (url) void Linking.openURL(url).catch(() => {}); }
      else toast(t(cards ? "pay.many" : r.orders.length > 1 ? "checkout.done_many" : "checkout.done"));
      router.dismissTo("/orders"); if (r.orders.length === 1) router.push(`/orders/${r.orders[0].id}`);
    } catch (e) { if (e instanceof StoreApiError && e.code === "cart_changed") await l.reload(); throw e; } // يعرض الأسعار الجديدة ليؤكدها
  });
  return <Screen title={t("checkout.title")} of={l} foot={!!stores.length && <><ErrorNote error={go.error} />{!!sums.size && <Sum bold k={t("cart.total")} v={[...sums].map(([currency, amount]) => formatMoney({ amount, currency }, lang)).join(" + ")} />}<Btn kind="main" title={t(ready.length === 1 && ready[0].pay === "online" ? "pay.now" : "checkout.confirm")} busy={go.busy} disabled={!ready.length} onPress={() => void go.run()} /></>}>
    <Unverified /><View style={{ gap: 8 }}><H>{t("checkout.address")}</H>{list.map((x) => <Choice key={x.id} on={x.id === a.id} press={() => choose(x.id)} title={x.label ?? x.recipient} sub={join([x.label && x.recipient, x.line1, x.city, x.region, x.country !== "DZ" && countryName(x.country, lang)], lang)} />)}<LinkTxt onPress={add}>{t("account.add_address")}</LinkTxt></View>
    <Load of={l}>{() => stores.length ? <>{stores.map((s) => <View key={s.store.id} style={{ gap: 10 }}><H>{s.store.name}</H>{s.items.map((i) => <Sum key={i.variantId} k={`${join([pick(i.title, lang), options(i.options)], lang)} \u2066× ${i.qty}\u2069`} v={i.state === "ok" ? formatMoney({ ...i.price, amount: i.price.amount * i.qty }, lang) : i.state === "gone" ? t("cart.gone") : t("cart.short", { n: i.available ?? 0 })} />)}
        {s.items.some((i) => i.state !== "ok") ? <Note bad>{t("checkout.skipped_changed")}</Note> : !s.rate ? <Note bad>{t("checkout.no_rate", { store: s.store.name, country: a.commune ? a.city : countryName(a.country, lang) })}</Note>
          : <><Txt w={500}>{t("checkout.delivery")}</Txt>{s.rates!.map((r) => <Choice key={r.id} on={r.id === s.rate!.id} press={() => setRate({ ...rate, [s.store.id]: r.id })} title={r.name} sub={join([r.name !== t(`ship.kind.${r.kind}`) && t(`ship.kind.${r.kind}`), days(t, r)], lang)} end={r.price.amount ? formatMoney(r.price, lang) : t("cart.free")} />)}
            {s.online && <><Txt w={500}>{t("order.payment")}</Txt>{(["cod", "online"] as const).map((k) => <Choice key={k} on={s.pay === k} press={() => setHow({ ...how, [s.store.id]: k })} title={t(`pay.${k}`)} sub={t(k === "online" && s.online === "test" ? "pay.test_hint" : `pay.${k}_hint`)} />)}</>}
            <Field label={t("checkout.note")} optional maxLength={500} value={note[s.store.id] ?? ""} onChangeText={(v) => setNote({ ...note, [s.store.id]: v })} /><Sum bold k={t("cart.total")} v={formatMoney({ ...s.subtotal, amount: s.subtotal.amount + s.rate.price.amount }, lang)} /></>}</View>)}
      {ready.every((s) => !s.online) && <View><H>{t("order.payment")}</H><Txt>{t("checkout.cod")}</Txt></View>}</> : <Empty text={t("cart.empty")} action={t("c.go_market")} onAction={() => router.dismissTo("/")} />}</Load></Screen>;
}
