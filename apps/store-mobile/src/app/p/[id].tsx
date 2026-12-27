import { Image } from "expo-image";
import { router, useLocalSearchParams, usePathname } from "expo-router";
import { useRef, useState, type ComponentRef } from "react";
import { Pressable, ScrollView, Share, View } from "react-native";
import { endpoints as E, formatMoney, ratesFor, type PublicProduct, type PublicRate } from "@whsto/store-api";
import { accentOf, days, isGone, join, offOf, pick, placeLabel, short } from "@whsto/store-shared";
import { ProductRail } from "../../components/feed";
import { PlaceButton } from "../../components/places";
import { PostToWhsto } from "../../components/social";
import { Reviews } from "../../components/reviews";
import { Badge, Qty, Report } from "../../components/shop";
import { Btn, Card, Corner, Empty, ErrorNote, H, Icon, IconBtn, Img, LinkTxt, Load, Note, Row, Score, Screen, Section, Sum, Tag, Txt } from "../../components/ui";
import { store } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { useCart } from "../../lib/cart";
import { WEB_URL } from "../../lib/config";
import { useAction, useLoad } from "../../lib/hooks";
import { useFavorites } from "../../lib/favorites";
import { useT } from "../../lib/i18n";
import { usePlace } from "../../lib/place";
import { PAD, useC } from "../../lib/theme";

export default function Product() {
  const { id } = useLocalSearchParams<{ id: string }>(), { t } = useT(), l = useLoad(id, () => store.call(E.product, { params: { id } }), true);
  if (isGone(l.error)) return <Screen><Empty text={t("product.gone")} action={t("c.go_market")} onAction={() => router.dismissTo("/")} /></Screen>;
  return l.data ? <View_ key={l.data.product.id} p={l.data.product} delivery={l.data.delivery} reload={l.reload} /> : <Screen><Load of={l}>{() => null}</Load></Screen>;
}
/** هل يصل المنتج إلى مكان الزبون، وبكم */
function Reach({ rates }: { rates: PublicRate[] }) {
  const { t, lang } = useT(), { place } = usePlace(), list = place ? ratesFor(rates, { country: "DZ", wilaya: place.wilaya, commune: place.commune }) : [], name = place ? placeLabel(place, lang) : "";
  return <Card style={{ gap: 6 }}><View style={{ flexDirection: "row", gap: 10, alignItems: "center" }}><Icon name="truck" /><Txt w={place ? 700 : 400} style={{ flex: 1 }}>{!place ? t("product.reach_ask") : list.some((r) => r.kind !== "pickup") ? t("product.reach_yes", { place: name }) : t("product.reach_no", { place: name })}</Txt></View>
    {list.map((r) => <Sum key={r.id} k={join([r.name, r.name !== t(`ship.kind.${r.kind}`) && t(`ship.kind.${r.kind}`), days(t, r)], lang)} v={r.price.amount ? formatMoney(r.price, lang) : t("cart.free")} />)}<PlaceButton change />
    <View style={{ flexDirection: "row", gap: 10, alignItems: "center" }}><Icon name="cash" /><Txt>{t("product.cod")}</Txt></View></Card>;
}
/** صور بعرض الشاشة تُسحب. الاتجاه ثابت من اليسار في كل اللغات كي يطابق العدّاد موضع السحب */
function Gallery({ p }: { p: PublicProduct }) {
  const { t, lang } = useT(), c = useC(), [w, setW] = useState(0), [at, setAt] = useState(0), view = useRef<ComponentRef<typeof ScrollView>>(null), many = p.images.length > 1;
  return <View style={{ backgroundColor: c.card }}><View onLayout={(e) => setW(e.nativeEvent.layout.width)} style={{ width: "100%", aspectRatio: 1, backgroundColor: c.street, alignItems: "center", justifyContent: "center" }}>
      {!p.images.length ? <Icon name="image" size={64} color={c.dim} /> : w > 0 && <ScrollView ref={view} horizontal pagingEnabled scrollEnabled={many} showsHorizontalScrollIndicator={false} scrollEventThrottle={32} onScroll={(e) => setAt(Math.max(0, Math.min(p.images.length - 1, Math.round(e.nativeEvent.contentOffset.x / w))))} style={{ width: w, direction: "ltr" }}>{p.images.map((x, i) => <Image key={x.mediaId} source={x.url} contentFit="cover" transition={150} accessibilityLabel={i ? t("product.image", { n: i + 1 }) : pick(p.title, lang)} style={{ width: w, height: w }} />)}</ScrollView>}
      {many && <Corner at="end" style={{ padding: 12 }}><View style={{ backgroundColor: "#1b1033b3", borderRadius: 14, paddingHorizontal: 12 }}><Txt size={13} w={500} color="#ffffff">{t("product.n_of", { a: at + 1, b: p.images.length })}</Txt></View></Corner>}</View>
    {many && <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ direction: "ltr" }} contentContainerStyle={{ gap: 6, padding: 8 }}>{p.images.map((x, i) => <Pressable key={x.mediaId} accessibilityRole="button" accessibilityLabel={t("product.image", { n: i + 1 })} accessibilityState={{ selected: i === at }} onPress={() => { setAt(i); view.current?.scrollTo({ x: i * w, animated: true }); }} style={{ borderWidth: 2, borderRadius: 8, borderColor: i === at ? c.main : "transparent" }}><Img url={x.url} style={{ width: 52, height: 52 }} /></Pressable>)}</ScrollView>}</View>;
}
function Similar({ p }: { p: PublicProduct }) {
  const { t } = useT(), cat = p.categoryId, l = useLoad(`sim${p.id}`, async () => (cat ? (await store.call(E.marketplaceProducts, { query: { categoryId: cat, limit: 10 } })).items.filter((x) => x.id !== p.id) : []));
  return l.data?.length ? <Section title={t("product.similar")} onAll={() => router.push({ pathname: "/search", params: { cat: cat! } })}><ProductRail items={l.data} /></Section> : null;
}
function View_({ p, delivery, reload }: { p: PublicProduct; delivery: PublicRate[]; reload(): Promise<void> }) {
  const { t, lang, rtl } = useT(), c = useC(), path = usePathname(), { me } = useAuth(), cart = useCart(), fav = useFavorites(), liked = fav.has(p.id), names = [...new Set(p.variants.flatMap((v) => Object.keys(v.options)))], first = p.variants.find((v) => v.inStock) ?? p.variants[0];
  const [sel, setSel] = useState<Record<string, string>>(first?.options ?? {}), [qty, setQty] = useState(1), [added, setAdded] = useState(false), v = names.length ? p.variants.find((x) => names.every((n) => x.options[n] === sel[n])) : first;
  // اختيار قيمة لا تتوافق مع البقية ينتقل إلى أقرب تركيبة موجودة
  const choose = (n: string, val: string) => { const next = { ...sel, [n]: val }; setAdded(false); setSel((p.variants.find((x) => names.every((m) => x.options[m] === next[m])) ?? p.variants.filter((x) => x.options[n] === val).sort((a, b) => Number(b.inStock) - Number(a.inStock))[0])?.options ?? next); };
  const add = useAction(async () => { setAdded(false); await cart.add(v!.id, qty); setAdded(true); setQty(1); }), buy = useAction(async () => { await cart.add(v!.id, qty); setQty(1); router.push({ pathname: "/checkout", params: { store: p.store.id } }); });
  const about = pick(p.description, lang), can = p.store.acceptsOrders && !!v?.inStock, off = offOf(v), title = pick(p.title, lang), side = (icon: "shop" | "chat", label: string, go: () => void) => <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={go} style={{ width: 46, minHeight: 48, alignItems: "center", justifyContent: "center" }}><Icon name={icon} size={21} /><Txt size={11} dim numberOfLines={1} style={{ lineHeight: 17 }}>{t(icon === "shop" ? "product.store" : "product.chat")}</Txt></Pressable>;
  const chat = () => router.push(me ? `/chats/${p.store.id}?product=${p.id}` : { pathname: "/login", params: { next: path } }), shop = () => router.push(`/s/${p.store.slug}`);
  return <Screen page flush title="" of={{ reload }} right={<><IconBtn name="search" label={t("nav.search")} onPress={() => router.push({ pathname: "/search", params: { focus: "1" } })} /><IconBtn name="heart" on={liked} label={t(liked ? "fav.remove" : "fav.add")} onPress={() => void fav.toggle(p.id)} /><IconBtn name="share" label={t("c.share")} onPress={() => void Share.share({ message: `${title}\n${WEB_URL}/p/${p.id}` }).catch(() => {})} /><IconBtn name="cart" badge={cart.count} label={t("cart.view")} onPress={() => router.navigate("/cart")} /></>}
    foot={<><ErrorNote error={add.error ?? buy.error} />{added && <Row style={{ justifyContent: "space-between" }}><Txt w={500} color={c.good} accessibilityLiveRegion="polite">{t("product.added")}</Txt><LinkTxt style={{ minHeight: 30 }} onPress={() => router.navigate("/cart")}>{t("cart.view")}</LinkTxt></Row>}<View style={{ flexDirection: "row", gap: 6, alignItems: "center" }}>{side("shop", t("product.visit"), shop)}{side("chat", t("product.ask"), chat)}<Btn title={t("product.add")} busy={add.busy} disabled={!can || buy.busy} onPress={() => void add.run()} style={{ flex: 1, paddingHorizontal: 6, borderColor: c.main }} color={c.main} /><Btn kind="main" title={t("product.buy")} busy={buy.busy} disabled={!can || add.busy} onPress={() => void buy.run()} style={{ flex: 1, paddingHorizontal: 6 }} /></View></>}>
    <Gallery p={p} />
    <View style={{ paddingHorizontal: PAD - 4, gap: 12, marginTop: -4 }}>
      <Card style={{ gap: 6 }}>{v ? <View style={{ flexDirection: "row", alignItems: "baseline", flexWrap: "wrap", gap: 10 }}><Txt size={28} w={700} color={off ? c.bad : c.ink} style={{ lineHeight: 40 }}>{formatMoney(v.price, lang)}</Txt>{v.compareAt && <Txt dim style={{ textDecorationLine: "line-through" }}>{formatMoney(v.compareAt, lang)}</Txt>}{!!off && <View style={{ backgroundColor: c.gold, borderRadius: 6, paddingHorizontal: 8 }}><Txt size={14} w={700} color="#1b1033">{t("product.off", { n: off })}</Txt></View>}</View> : <Txt color={c.bad}>{t("product.no_combo")}</Txt>}
        <Txt size={19} w={500} accessibilityRole="header" style={{ lineHeight: 30 }}>{title}</Txt><Row style={{ gap: 14 }}><Score size={15} value={p.rating.average} count={p.rating.count} />{p.sold > 0 && <Txt size={15} dim>{t("product.sold", { n: short(p.sold) })}</Txt>}{v && <Tag tone={v.inStock ? "good" : "bad"}>{t(v.inStock ? "product.in_stock" : "product.out")}</Tag>}</Row></Card>
      <Card>{names.map((n) => <View key={n} style={{ gap: 6 }}><Txt w={700}>{n}</Txt><Row style={{ gap: 8 }}>{[...new Set(p.variants.map((x) => x.options[n]).filter(Boolean))].map((val) => <Pressable key={val} accessibilityRole="radio" accessibilityState={{ checked: sel[n] === val }} onPress={() => choose(n, val)} style={{ minWidth: 48, minHeight: 44, paddingHorizontal: 14, borderRadius: 8, borderWidth: 2, borderColor: sel[n] === val ? c.main : c.line, backgroundColor: sel[n] === val ? c.soft : "transparent", alignItems: "center", justifyContent: "center" }}><Txt w={sel[n] === val ? 700 : 400}>{val}</Txt></Pressable>)}</Row></View>)}
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}><Txt w={700}>{t("prod.stock")}</Txt><Qty value={qty} label={t("prod.stock")} onChange={setQty} /></View></Card>
      {!p.store.acceptsOrders ? <Note>{t("product.no_orders")}</Note> : <Reach rates={delivery} />}
      <Card><Pressable accessibilityRole="link" accessibilityLabel={p.store.name} onPress={shop} style={{ flexDirection: "row", alignItems: "center", gap: 12 }}><Badge name={p.store.name} accent={accentOf({ slug: p.store.slug, theme: { accent: p.store.accent ?? undefined } })} size={46} /><View style={{ flex: 1 }}><Txt w={700}>{p.store.name}</Txt><Score value={p.store.rating.average} count={p.store.rating.count} /></View><Txt size={14} w={500} color={c.main}>{t("product.visit")}</Txt><Icon name="next" flip={rtl} size={16} color={c.main} /></Pressable></Card>
      {me && <PostToWhsto id={p.id} title={title} />}
      {!!about && <Card><H size={18}>{t("product.about")}</H><Txt>{about}</Txt></Card>}
      <Reviews of={{ product: p.id }} /></View>
    <Similar p={p} /><View style={{ paddingHorizontal: PAD }}><Report label={t("report.product")} storeId={p.store.id} productId={p.id} /></View></Screen>;
}
