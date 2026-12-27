import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Linking, Pressable, ScrollView, View } from "react-native";
import { can, endpoints as E, formatMoney, ORDER_STATUSES, type MerchantStore, type OrderStatus } from "@whsto/store-api";
import { accentOf, isGone, pick } from "@whsto/store-shared";
import { Gate, OrderRow, Unverified } from "../../../components/shop";
import { SellerReviews } from "../../../components/reviews";
import { Coupons, StoreLink } from "../../../components/coupons";
import { Plan, PlanNotice, Stats } from "../../../components/plan";
import { ChatRow } from "../../../components/chat";
import { StoreProfile } from "../../../components/profile";
import { Appeal, Shipping } from "../../../components/sell";
import { Btn, Empty, ErrorNote, Img, LinkTxt, Load, More, Note, Row, Screen, SearchBox, Select, Tag, Txt, useToast } from "../../../components/ui";
import { store } from "../../../lib/api";
import { useAuth } from "../../../lib/auth";
import { WEB_URL } from "../../../lib/config";
import { useAction, useLoad, usePages } from "../../../lib/hooks";
import { useT } from "../../../lib/i18n";
import { useFresh } from "../../../lib/live";
import { useC } from "../../../lib/theme";

export default function Manage() { const { t } = useT(), { me } = useAuth(); return me ? <Inner key={me.id} /> : <Screen title={t("sell.title")}><Gate>{null}</Gate></Screen>; }
function Inner() {
  const { storeId } = useLocalSearchParams<{ storeId: string }>(), { t } = useT(), l = useLoad(storeId, () => store.call(E.merchantStore, { params: { storeId } }), true), [n, setN] = useState(0);
  return <Screen title={l.data?.store.name ?? t("sell.title")} of={{ reload: async () => { await l.reload(); setN(n + 1); } }}>{isGone(l.error) ? <Empty text={t("err.store_not_found")} /> : <Load of={l}>{(d) => <Body s={d.store} set={(s) => l.set({ store: s })} tick={n} />}</Load>}</Screen>;
}
type Tab = "orders" | "chats" | "reviews" | "products" | "shipping" | "coupons" | "stats" | "plan" | "settings";
function Body({ s, set, tick }: { s: MerchantStore; set(s: MerchantStore): void; tick: number }) {
  const { t } = useT(), c = useC(), toast = useToast(), params = { storeId: s.id }, sees = can(s.role, "orders.read"), [tab, setTab] = useState<Tab>(sees ? "orders" : "products"), locked = s.moderation === "suspended" || s.status === "closed", edit = can(s.role, "store.update");
  const status = useAction(async (to: "active" | "paused") => { set((await store.call(E.setStoreStatus, { params, body: { status: to } })).store); toast(t(to === "active" ? "sell.published" : "sell.paused")); }), rates = useLoad(`r${s.id}${tick}${tab}`, () => store.call(E.shippingRates, { params }), true);
  return <><Row><Tag tone={s.status === "active" ? "good" : "plain"}>{t(`sell.status.${s.status}`)}</Tag>{s.status === "active" && s.moderation !== "suspended" && !s.planLocked && <LinkTxt onPress={() => router.push(`/s/${s.slug}`)}>{t("sell.view")}</LinkTxt>}</Row><Unverified />
    {s.moderation !== "ok" && <Note bad><Txt color={c.bad}>{t(`sell.${s.moderation}`, { reason: s.moderationReason ?? "" })}</Txt>{edit && <Appeal storeId={s.id} />}</Note>}
    {!locked && can(s.role, "store.publish") && (s.status === "active" ? <Btn title={t("sell.pause")} busy={status.busy} onPress={() => void status.run("paused")} /> : <Btn kind="main" title={t("sell.publish")} busy={status.busy} onPress={() => void status.run("active")} />)}<ErrorNote error={status.error} />
    {!locked && !s.planLocked && <StoreLink s={s} live={s.status === "active"} />}
    {!locked && tab !== "plan" && <PlanNotice s={s} onGo={() => setTab("plan")} />}
    {s.status === "active" && !locked && edit && tab !== "shipping" && rates.data && !rates.data.items.some((r) => r.active) && <Note><Txt>{t("ship.none_yet")}</Txt><LinkTxt onPress={() => setTab("shipping")}>{t("ship.add")}</LinkTxt></Note>}
    <ScrollView horizontal showsHorizontalScrollIndicator={false} accessibilityRole="tablist" style={{ borderBottomWidth: 1, borderColor: c.line, flexGrow: 0 }} contentContainerStyle={{ flexGrow: 1 }}>{([...(sees ? ["orders", "chats"] : []), "products", "reviews", "shipping", ...(sees ? ["coupons", "stats"] : []), "plan", ...(edit ? ["settings"] : [])] as Tab[]).map((k) => <Pressable key={k} accessibilityRole="tab" accessibilityState={{ selected: tab === k }} onPress={() => setTab(k)} style={{ flexGrow: 1, paddingHorizontal: 12, minHeight: 46, alignItems: "center", justifyContent: "center", borderBottomWidth: 3, borderColor: tab === k ? accentOf(s) : "transparent" }}><Txt w={tab === k ? 700 : 400} dim={tab !== k}>{t(`sell.tab.${k}`)}</Txt></Pressable>)}</ScrollView>
    {tab === "orders" ? <Orders key={tick} s={s} /> : tab === "chats" ? <Chats key={tick} s={s} /> : tab === "reviews" ? <SellerReviews key={tick} storeId={s.id} write={can(s.role, "orders.write")} /> : tab === "coupons" ? <Coupons key={tick} s={s} write={!locked && edit} /> : tab === "stats" ? <Stats key={tick} s={s} /> : tab === "plan" ? <Plan key={tick} s={s} locked={locked} /> : tab === "settings" ? <StoreProfile s={s} set={set} locked={locked} /> : tab === "products" ? <Products key={tick} s={s} locked={locked} /> : <Shipping s={s} write={!locked && edit} of={rates} />}
    {edit && <View><Txt size={14} dim>{t("sell.on_web")}</Txt><LinkTxt onPress={() => void Linking.openURL(`${WEB_URL}/sell/${s.id}/settings`)}>{t("sell.open_web")}</LinkTxt></View>}</>;
}
function Chats({ s }: { s: MerchantStore }) {
  const { t } = useT(), l = usePages("chats", (cursor) => store.call(E.merchantChats, { params: { storeId: s.id }, query: { cursor } }), true); useFresh(l.reload, (h) => h.storeId === s.id);
  return <><Load of={l}>{(d) => d.items.length ? <View>{d.items.map((x) => <ChatRow key={x.id} chat={x} me="seller" onPress={() => router.push(`/sell/${s.id}/chats/${x.id}`)} />)}</View> : <Empty text={t("chat.none_seller")} />}</Load><More of={l} /></>;
}
function Orders({ s }: { s: MerchantStore }) {
  const { t } = useT(), [q, setQ] = useState(""), [typed, setTyped] = useState(""), [status, setStatus] = useState("");
  const l = usePages(JSON.stringify([q, status]), (cursor) => store.call(E.merchantOrders, { params: { storeId: s.id }, query: { q: q || undefined, status: (status || undefined) as OrderStatus | undefined, cursor } }), true);
  return <><SearchBox label={t("so.search")} value={typed} onChange={(v) => { setTyped(v); if (!v) setQ(""); }} onGo={() => setQ(typed.trim())} /><Row><Select compact label={t("prod.any_status")} value={status} onChange={setStatus} empty={t("prod.any_status")} options={ORDER_STATUSES.map((x) => ({ value: x, label: t(`order.status.${x}`) }))} /></Row>
    <Load of={l}>{(d) => <>{d.waiting > 0 && status !== "placed" && !q && <Note><Txt>{t("so.waiting", { n: d.waiting })}</Txt><LinkTxt onPress={() => setStatus("placed")}>{t("so.show_waiting")}</LinkTxt></Note>}
      {d.items.length ? <View>{d.items.map((o) => <OrderRow key={o.id} o={o} name={o.recipient ?? t("so.erased")} extra={o.city} onPress={() => router.push(`/sell/${s.id}/orders/${o.id}`)} />)}</View> : <Empty text={t(q || status ? "market.no_results" : "so.empty")} />}</>}</Load><More of={l} /></>;
}
function Products({ s, locked }: { s: MerchantStore; locked: boolean }) {
  const { t, lang } = useT(), c = useC(), [q, setQ] = useState(""), [typed, setTyped] = useState(""), l = usePages(q, (cursor) => store.call(E.merchantProducts, { params: { storeId: s.id }, query: { q: q || undefined, cursor } }), true);
  return <>{!locked && can(s.role, "products.write") && <Btn kind="main" icon="plus" title={t("prod.new")} onPress={() => router.push(`/sell/${s.id}/products/new`)} />}<SearchBox label={t("prod.search")} value={typed} onChange={(v) => { setTyped(v); if (!v) setQ(""); }} onGo={() => setQ(typed.trim())} />
    <Load of={l}>{(d) => d.items.length ? <View>{d.items.map((p) => {
      const v = p.variants.filter((x) => x.active), stock = v.every((x) => x.trackStock) ? v.reduce((n, x) => n + x.stock, 0) : null, low = v.length ? Math.min(...v.map((x) => x.price.amount)) : null;
      return <Pressable key={p.id} accessibilityRole="link" onPress={() => router.push(`/sell/${s.id}/products/${p.id}`)} style={({ pressed }) => ({ flexDirection: "row", gap: 12, paddingVertical: 12, borderBottomWidth: 1, borderColor: c.line, opacity: pressed ? 0.7 : 1 })}><Img url={p.images[0]?.url} size={56} /><View style={{ flex: 1, gap: 2 }}><Txt w={700}>{pick(p.title, lang, s.defaultLocale)}</Txt>
        <Row>{low !== null && <Txt size={15}>{formatMoney({ amount: low, currency: s.currency }, lang)}</Txt>}{stock !== null && <Txt size={15} color={stock ? c.dim : c.bad}>{stock ? t("prod.on_hand", { n: stock }) : t("product.out")}</Txt>}</Row><Tag tone={p.moderation === "removed" ? "bad" : p.status === "active" ? "good" : "plain"}>{p.moderation === "removed" ? t("prod.removed", { reason: p.moderationReason ?? "" }) : t(`prod.status.${p.status}`)}</Tag></View></Pressable>;
    })}</View> : <Empty text={t(q ? "market.no_results" : "prod.empty")} />}</Load><More of={l} /></>;
}
