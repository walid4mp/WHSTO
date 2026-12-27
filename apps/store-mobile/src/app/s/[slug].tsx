import { Image } from "expo-image";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Linking, Share, Text, View } from "react-native";
import { endpoints as E, type PublicRate, type PublicStore } from "@whsto/store-api";
import { accentOf, BROWSE, browseQuery, distanceText, inkOn, isGone, join, kmBetween, mapLink, pick } from "@whsto/store-shared";
import { communeLabel, deliveryPlaces } from "@whsto/store-shared/place";
import { BrowseBar, Feed } from "../../components/feed";
import { Reviews } from "../../components/reviews";
import { Report } from "../../components/shop";
import { Awning, Dusk } from "../../components/Shopfront";
import { Btn, Card, Empty, H, Load, Row, Score, Screen, SearchBox, Txt } from "../../components/ui";
import { store } from "../../lib/api";
import { WEB_URL } from "../../lib/config";
import { useLoad, usePages } from "../../lib/hooks";
import { countryName, useT } from "../../lib/i18n";
import { usePlace } from "../../lib/place";
import { FONT, NIGHT, PAD } from "../../lib/theme";

export default function StorePage() {
  // المتجر الذي غيّر رابطه: الخادم يعيده بالرابط القديم أيضاً
  const { slug } = useLocalSearchParams<{ slug: string }>(), { t } = useT(), [q, setQ] = useState(""), [typed, setTyped] = useState(""), [b, setB] = useState(BROWSE), l = useLoad(slug, () => store.call(E.storeBySlug, { params: { slug } }));
  const { currency: _one, ...f } = browseQuery(b, l.data?.store.currency ?? "DZD"); // متجر واحد = عملة واحدة
  const items = usePages(JSON.stringify([slug, q, b]), (cursor) => store.call(E.storeProducts, { params: { slug: l.data?.movedTo ?? slug }, query: { ...f, q: q || undefined, cursor, limit: 20 } }));
  if (isGone(l.error)) return <Screen><Empty text={t("store.gone")} action={t("c.go_market")} onAction={() => router.dismissTo("/")} /></Screen>;
  return <Screen raw page title={l.data?.store.name}><Load of={l}>{({ store: s, products, delivery }) => <Feed of={items} reload={l.reload}
    header={<View style={{ gap: 14, paddingBottom: 4 }}><Stage s={s} /><View style={{ paddingHorizontal: PAD - 4, gap: 12 }}><Card><Profile s={s} products={products} delivery={delivery} /></Card><Reviews of={{ slug: s.slug }} /><H>{t("store.products")}</H><SearchBox label={t("store.search")} value={typed} onChange={(v) => { setTyped(v); if (!v) setQ(""); }} onGo={() => setQ(typed.trim())} /></View><BrowseBar currency={s.currency} value={b} onChange={setB} /></View>}
    empty={<Empty text={t(q || b !== BROWSE ? "market.no_results" : "store.empty")} action={q || b !== BROWSE ? t("market.clear") : undefined} onAction={() => { setQ(""); setTyped(""); setB(BROWSE); }} />} />}</Load></Screen>;
}
const useWhere = (s: PublicStore) => { const { t, lang } = useT(), { place } = usePlace(), l = s.location; return { name: l?.commune ? communeLabel(l.commune, lang) : countryName(s.country, lang), away: place && l ? t("store.away", { d: distanceText(t, kmBetween(place, l)) }) : "" }; };
/** المشهد: الغلاف تحت مظلة المتجر، والاسم أسفله */
function Stage({ s }: { s: PublicStore }) {
  const { rtl } = useT(), a = accentOf(s), w = useWhere(s);
  return <View style={{ minHeight: 220, justifyContent: "flex-end", backgroundColor: NIGHT.bg, overflow: "hidden" }}>
    {s.coverUrl ? <><Image source={s.coverUrl} contentFit="cover" transition={400} style={{ position: "absolute", top: 0, bottom: 0, left: 0, right: 0 }} /><Dusk alpha to={NIGHT.bg} id="cover" /></> : <Dusk from={a} to={NIGHT.bg} id="bare" />}
    <View style={{ position: "absolute", top: 0, left: 0, right: 0 }}>{s.theme.template === "classic" ? <Awning accent={a} h={40} /> : <View style={{ height: 10, backgroundColor: a }} />}</View>
    <View style={{ flexDirection: "row", alignItems: "center", gap: 14, padding: PAD, paddingTop: 64 }}><View aria-hidden style={{ width: 88, height: 88, borderRadius: 44, borderWidth: 3, borderColor: "#ffffff", backgroundColor: a, alignItems: "center", justifyContent: "center", overflow: "hidden" }}>{s.logoUrl ? <Image source={s.logoUrl} contentFit="cover" style={{ width: 82, height: 82 }} /> : <Text style={{ fontFamily: FONT.sign, fontSize: 44, color: inkOn(a) }}>{[...s.name.trim()][0]}</Text>}</View>
      <View style={{ flex: 1 }}><Text accessibilityRole="header" style={{ fontFamily: FONT.sign, fontSize: 38, lineHeight: 46, color: "#ffffff", textAlign: rtl ? "right" : "left" }}>{s.name}</Text><Txt color="#ffffff">{w.name}</Txt>{!!w.away && <Txt color={NIGHT.lamp}>{w.away}</Txt>}</View></View></View>;
}
function Profile({ s, products, delivery }: { s: PublicStore; products: number; delivery: PublicRate[] }) {
  const { t, lang } = useT(), about = pick(s.description, lang, s.defaultLocale), l = s.location, w = useWhere(s), to = deliveryPlaces(delivery, lang, t), abroad = [...new Set(delivery.flatMap((r) => r.countries))].filter((c) => c !== "DZ").map((c) => countryName(c, lang));
  const names = [...to.names.slice(0, 6), to.names.length > 6 && t("store.more_places", { n: to.names.length - 6 }), ...abroad.slice(0, 4)], since = new Date(s.createdAt), fact = (k: string, v: string) => <View style={{ flexDirection: "row", gap: 12 }}><Txt dim style={{ width: 110 }}>{k}</Txt><Txt style={{ flex: 1 }}>{v}</Txt></View>;
  return <View style={{ gap: 14 }}>{!!about && <Txt size={17}>{about}</Txt>}
    <Btn kind="main" icon="chat" title={t("store.message")} onPress={() => router.push(`/chats/${s.id}`)} /><Row>{l?.exact && <Btn icon="pin" title={t("store.directions")} onPress={() => void Linking.openURL(mapLink(l))} />}<Btn icon="share" title={t("store.share")} onPress={() => void Share.share({ message: `${s.name}\n${WEB_URL}/s/${s.slug}` }).catch(() => {})} /></Row>
    <View style={{ gap: 6 }}>{s.rating.count > 0 && <View style={{ flexDirection: "row", gap: 12 }}><Txt dim style={{ width: 110 }}>{t("sell.tab.reviews")}</Txt><Score size={16} value={s.rating.average} count={s.rating.count} /></View>}{fact(t("store.count"), String(products))}{fact(t("store.since"), `\u2066${String(since.getMonth() + 1).padStart(2, "0")}/${since.getFullYear()}\u2069`)}{l && fact(t("store.where"), join([w.name, l.note], lang))}{fact(t("store.delivers"), delivery.some((r) => !r.countries.length) ? t("ship.everywhere") : names.some(Boolean) ? join(names, lang) : t("store.no_delivery"))}</View><Report label={t("report.store")} storeId={s.id} /></View>;
}
