import { router } from "expo-router";
import { useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { endpoints as E } from "@whsto/store-api";
import { distanceText, kmBetween, pick, placeLabel, rough } from "@whsto/store-shared";
import { ProductGrid } from "../../components/shop";
import { PlaceButton, PlaceSheet } from "../../components/places";
import { Dusk, Shopfront } from "../../components/Shopfront";
import { Btn, Empty, H, IconBtn, Load, More, Row, Screen, SearchBox, Select, Txt, useOptions } from "../../components/ui";
import { store } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { useLoad, usePages } from "../../lib/hooks";
import { countries, countryName, useT } from "../../lib/i18n";
import { usePlace } from "../../lib/place";
import { FONT, NIGHT, PAD } from "../../lib/theme";

export default function Market() {
  const { t, lang, rtl } = useT(), { place } = usePlace(), [nearOn, setNear] = useState(false), [asking, setAsking] = useState(false), near = nearOn ? place : null, pos = near ? rough(near) : {}, here = near ? placeLabel(near, lang) : "", { me } = useAuth(), [typed, setTyped] = useState(""), [q, setQ] = useState(""), [cat, setCat] = useState(""), [country, setCountry] = useState("");
  const f = { q: q || undefined, country: country || undefined, ...pos }, cats = useLoad("cats", () => store.call(E.categories, {}));
  const stores = usePages(JSON.stringify(["s", q, country, pos]), (cursor) => store.call(E.marketplaceStores, { query: { ...f, cursor, limit: 12 } }));
  const items = usePages(JSON.stringify(["p", q, country, cat, pos]), (cursor) => store.call(E.marketplaceProducts, { query: { ...f, categoryId: cat || undefined, cursor, limit: 24 } }));
  const bell = useLoad(`bell${me?.id}`, async () => (me ? (await store.call(E.notifications, { query: { limit: 1 } })).unread : 0), true), chats = useLoad(`chats${me?.id}`, async () => (me ? (await store.call(E.chatUnread, {})).count : 0), true);
  const list = useOptions(() => countries(lang), lang), filtered = !!(q || country || cat), clear = () => { setQ(""); setTyped(""); setCat(""); setCountry(""); };
  return <Screen night flush back={false} of={{ reload: () => Promise.all([cats.reload(), stores.reload(), items.reload(), bell.reload(), chats.reload()]) }}
    top={<View style={{ flex: 1, flexDirection: "row", direction: "ltr", justifyContent: rtl ? "flex-end" : "flex-start", order: 0 } as object}><Text accessibilityRole="header" style={{ fontFamily: FONT.sign, fontSize: 26, lineHeight: 36, color: "#ffffff" }}>WHSTO <Text style={{ color: "#f5b83d" }}>STORE</Text></Text></View>}
    right={<><IconBtn name="chat" color="#ffffff" label={t("chat.title")} badge={chats.data} onPress={() => router.push("/chats")} /><IconBtn name="bell" color="#ffffff" label={t("nav.notifications")} badge={bell.data} onPress={() => router.push("/notifications")} /></>}>
    <View style={{ paddingBottom: 26, gap: 14 }}><Dusk />
    <View style={{ paddingHorizontal: PAD, paddingTop: 4 }}><SearchBox label={t("nav.search")} value={typed} onChange={(v) => { setTyped(v); if (!v) setQ(""); }} onGo={() => setQ(typed.trim())} /></View>
    <View style={{ paddingHorizontal: PAD, gap: 10 }}><PlaceButton color={NIGHT.lamp} /><Text accessibilityRole="header" style={{ fontFamily: FONT.sign, fontSize: 36, lineHeight: 46, color: NIGHT.ink, textAlign: rtl ? "right" : "left" }}>{q ? t("market.results", { q }) : near ? t("market.near_stores", { place: here }) : stores.data && !stores.data.items.length && !filtered ? t("market.first") : t("market.lead")}</Text>
      <View style={{ flexDirection: "row", borderWidth: 1.5, borderColor: "#ffffff52", borderRadius: 8 }}>{([false, true] as const).map((x) => <Pressable key={String(x)} accessibilityRole="button" accessibilityState={{ selected: !!near === x }} onPress={() => (x && !place ? setAsking(true) : setNear(x))} style={{ flex: 1, minHeight: 44, alignItems: "center", justifyContent: "center", borderRadius: 6, backgroundColor: !!near === x ? NIGHT.lamp : "transparent" }}><Txt w={500} color={!!near === x ? "#1b1033" : NIGHT.ink}>{t(x ? "market.nearest" : "market.newest")}</Txt></Pressable>)}</View></View>
    <View style={{ gap: 16 }}>
      <Load of={stores}>{(d) => d.items.length ? <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ direction: rtl ? "rtl" : "ltr" }} contentContainerStyle={{ paddingHorizontal: PAD + 8, gap: 28, alignItems: "flex-end" }}>
          {d.items.map((s) => <Shopfront key={s.id} night store={s} width={200} place={near && s.location ? distanceText(t, kmBetween(near, s.location)) : countryName(s.country, lang)} onPress={() => router.push(`/s/${s.slug}`)} />)}{d.nextCursor && <Btn title={t("c.more")} busy={stores.busy} onPress={() => void stores.more()} style={{ alignSelf: "center" }} />}</ScrollView>
        : <View style={{ paddingHorizontal: PAD + 8, gap: 16, alignItems: "center" }}>{!filtered && !near && <Shopfront night width={200} store={{ slug: "x", name: t("sell.name_sample"), theme: { template: "classic", accent: "#5b34c4" }, logoUrl: null, coverUrl: null }} />}{(near || filtered) && <Txt center color={NIGHT.ink}>{t(near ? "market.no_near" : "market.no_stores")}</Txt>}{!filtered && !near && <Btn kind="main" title={t("market.open_store")} onPress={() => router.push("/sell/new")} />}</View>}</Load></View></View>
    <View style={{ paddingHorizontal: PAD, gap: 14 }}><H>{near ? t("market.near_products", { place: here }) : t("market.products")}</H>
      <Row>{!!cats.data?.items.length && <Select compact label={t("prod.category")} value={cat} onChange={setCat} empty={t("market.all")} options={cats.data.items.map((x) => ({ value: x.id, label: pick(x.name, lang) }))} />}<Select compact label={t("market.country")} value={country} onChange={setCountry} empty={t("market.everywhere")} options={list} /></Row>
      <Load of={items}>{(d) => d.items.length ? <ProductGrid items={d.items} showStore from={near} /> : <Empty text={t(near ? "market.no_near" : filtered ? "market.no_results" : "market.no_products")} action={filtered ? t("market.clear") : undefined} onAction={clear} />}</Load><More of={items} /></View>{asking && <PlaceSheet close={() => setAsking(false)} done={() => setNear(true)} />}
  </Screen>;
}
