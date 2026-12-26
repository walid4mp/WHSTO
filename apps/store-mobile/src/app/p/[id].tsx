import { router, useLocalSearchParams, usePathname } from "expo-router";
import { useState } from "react";
import { Pressable, ScrollView, Share, View } from "react-native";
import { endpoints as E, formatMoney, ratesFor, type PublicProduct, type PublicRate } from "@whsto/store-api";
import { days, isGone, join, pick, placeLabel } from "@whsto/store-shared";
import { Qty, Report } from "../../components/shop";
import { PlaceButton } from "../../components/places";
import { Btn, Empty, ErrorNote, Img, LinkTxt, Load, Note, Row, Screen, Sum, Txt } from "../../components/ui";
import { store } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { WEB_URL } from "../../lib/config";
import { useAction, useLoad } from "../../lib/hooks";
import { useT } from "../../lib/i18n";
import { usePlace } from "../../lib/place";
import { useC } from "../../lib/theme";

export default function Product() {
  const { id } = useLocalSearchParams<{ id: string }>(), { t } = useT(), l = useLoad(id, () => store.call(E.product, { params: { id } }), true);
  if (isGone(l.error)) return <Screen><Empty text={t("product.gone")} action={t("c.go_market")} onAction={() => router.dismissTo("/")} /></Screen>;
  return l.data ? <View_ key={l.data.product.id} p={l.data.product} delivery={l.data.delivery} reload={l.reload} /> : <Screen><Load of={l}>{() => null}</Load></Screen>;
}
/** هل يصل المنتج إلى مكان الزبون، وبكم */
function Reach({ rates }: { rates: PublicRate[] }) {
  const { t, lang } = useT(), c = useC(), { place } = usePlace(), list = place ? ratesFor(rates, { country: "DZ", wilaya: place.wilaya, commune: place.commune }) : [], name = place ? placeLabel(place, lang) : "";
  return <View style={{ borderTopWidth: 1, borderBottomWidth: 1, borderColor: c.line, paddingVertical: 12, gap: 6 }}><Txt w={place ? 700 : 400}>{!place ? t("product.reach_ask") : list.some((r) => r.kind !== "pickup") ? t("product.reach_yes", { place: name }) : t("product.reach_no", { place: name })}</Txt>
    {list.map((r) => <Sum key={r.id} k={join([r.name, r.name !== t(`ship.kind.${r.kind}`) && t(`ship.kind.${r.kind}`), days(t, r)], lang)} v={r.price.amount ? formatMoney(r.price, lang) : t("cart.free")} />)}<PlaceButton change /></View>;
}
function View_({ p, delivery, reload }: { p: PublicProduct; delivery: PublicRate[]; reload(): Promise<void> }) {
  const { t, lang } = useT(), c = useC(), path = usePathname(), { me, setCount } = useAuth(), names = [...new Set(p.variants.flatMap((v) => Object.keys(v.options)))], first = p.variants.find((v) => v.inStock) ?? p.variants[0];
  const [sel, setSel] = useState<Record<string, string>>(first?.options ?? {}), [img, setImg] = useState(0), [qty, setQty] = useState(1), [added, setAdded] = useState(false), v = names.length ? p.variants.find((x) => names.every((n) => x.options[n] === sel[n])) : first;
  // اختيار قيمة لا تتوافق مع البقية ينتقل إلى أقرب تركيبة موجودة
  const choose = (n: string, val: string) => { const next = { ...sel, [n]: val }; setAdded(false); setSel((p.variants.find((x) => names.every((m) => x.options[m] === next[m])) ?? p.variants.filter((x) => x.options[n] === val).sort((a, b) => Number(b.inStock) - Number(a.inStock))[0])?.options ?? next); };
  const add = useAction(async () => { if (!me) { router.push({ pathname: "/login", params: { next: path } }); return; } setAdded(false); setCount((await store.call(E.addToCart, { body: { variantId: v!.id, qty } })).count); setAdded(true); setQty(1); });
  const about = pick(p.description, lang), can = p.store.acceptsOrders && !!v?.inStock;
  return <Screen title={p.store.name} of={{ reload }} foot={can && <><ErrorNote error={add.error} />{added && <Row style={{ justifyContent: "space-between" }}><Txt w={500} color={c.good} accessibilityLiveRegion="polite">{t("product.added")}</Txt><LinkTxt onPress={() => router.dismissTo("/cart")}>{t("cart.view")}</LinkTxt></Row>}<Row style={{ flexWrap: "nowrap" }}><Qty value={qty} label={t("prod.stock")} onChange={setQty} /><Btn kind="main" title={t("product.add")} busy={add.busy} onPress={() => void add.run()} style={{ flex: 1 }} /></Row></>}>
    <Img url={p.images[img]?.url} label={pick(p.title, lang)} style={{ width: "100%", aspectRatio: 0.9 }} />
    {p.images.length > 1 && <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>{p.images.map((x, i) => <Pressable key={x.mediaId} accessibilityRole="button" accessibilityLabel={t("product.image", { n: i + 1 })} accessibilityState={{ selected: i === img }} onPress={() => setImg(i)} style={{ borderWidth: 2, borderRadius: 8, borderColor: i === img ? c.main : "transparent" }}><Img url={x.url} size={56} /></Pressable>)}</ScrollView>}
    <View style={{ gap: 2 }}><Txt size={24} w={700} accessibilityRole="header">{pick(p.title, lang)}</Txt>{v ? <><Txt size={20} w={700}>{formatMoney(v.price, lang)}{v.compareAt && <Txt dim style={{ textDecorationLine: "line-through" }}>  {formatMoney(v.compareAt, lang)}</Txt>}</Txt><Txt color={v.inStock ? c.good : c.bad}>{t(v.inStock ? "product.in_stock" : "product.out")}</Txt></> : <Txt color={c.bad}>{t("product.no_combo")}</Txt>}</View>
    {names.map((n) => <View key={n} style={{ gap: 6 }}><Txt w={500}>{n}</Txt><Row style={{ gap: 8 }}>{[...new Set(p.variants.map((x) => x.options[n]).filter(Boolean))].map((val) => <Pressable key={val} accessibilityRole="radio" accessibilityState={{ checked: sel[n] === val }} onPress={() => choose(n, val)} style={{ minWidth: 48, minHeight: 44, paddingHorizontal: 12, borderRadius: 8, borderWidth: 2, borderColor: sel[n] === val ? c.main : c.line, alignItems: "center", justifyContent: "center" }}><Txt w={sel[n] === val ? 700 : 400}>{val}</Txt></Pressable>)}</Row></View>)}
    {!p.store.acceptsOrders && <Note>{t("product.no_orders")}</Note>}{p.store.acceptsOrders && <Reach rates={delivery} />}<Btn icon="chat" title={t("product.ask")} onPress={() => router.push(`/chats/${p.store.id}?product=${p.id}`)} />
    {!!about && <Txt>{about}</Txt>}<Row style={{ gap: 24 }}><LinkTxt onPress={() => router.push(`/s/${p.store.slug}`)}>{t("product.visit")}</LinkTxt><LinkTxt onPress={() => void Share.share({ message: `${pick(p.title, lang)}\n${WEB_URL}/p/${p.id}` }).catch(() => {})}>{t("c.share")}</LinkTxt></Row><Report label={t("report.product")} storeId={p.store.id} productId={p.id} /></Screen>;
}
