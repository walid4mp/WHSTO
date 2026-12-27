import { router } from "expo-router";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { endpoints as E } from "@whsto/store-api";
import { BROWSE, browseQuery, distanceText, kmBetween, rough } from "@whsto/store-shared";
import { BrowseBar, CategoryDot, Feed, loadCategories, ProductRail, Rail } from "../../components/feed";
import { PlaceButton } from "../../components/places";
import { Awning, Dusk, Shopfront } from "../../components/Shopfront";
import { Btn, Empty, Icon, IconBtn, Screen, Section, Txt } from "../../components/ui";
import { store } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { useLoad, usePages } from "../../lib/hooks";
import { countryName, useT } from "../../lib/i18n";
import { usePlace } from "../../lib/place";
import { FONT, NIGHT, PAD, useC } from "../../lib/theme";

/** ما يدخل السوق أول مرة: بحث، فتصنيفات، فتخفيضات حقيقية، فمتاجر الشارع، ثم منتجات لا تنتهي */
export default function Home() {
  const { t, lang, rtl } = useT(), c = useC(), { me } = useAuth(), { place } = usePlace(), [b, setB] = useState(BROWSE), near = b.sort === "near" ? place : null, q = browseQuery(b, "DZD", near && rough(near));
  const items = usePages(JSON.stringify(["home", q]), (cursor) => store.call(E.marketplaceProducts, { query: { ...q, cursor, limit: 20 } }));
  const cats = useLoad("cats", loadCategories), deals = useLoad("deals", () => store.call(E.marketplaceProducts, { query: { sale: "1", stock: "1", limit: 12 } })), top = useLoad("top", () => store.call(E.marketplaceProducts, { query: { sort: "rating", stars: 4, limit: 12 } })), stores = useLoad(`st${JSON.stringify(near)}`, () => store.call(E.marketplaceStores, { query: { limit: 12, ...(near ? rough(near) : {}) } }));
  const bell = useLoad(`bell${me?.id}`, async () => (me ? (await store.call(E.notifications, { query: { limit: 1 } })).unread : 0), true), chats = useLoad(`chats${me?.id}`, async () => (me ? (await store.call(E.chatUnread, {})).count : 0), true);
  // التصنيفات المعبأة أولاً، والبقية بعدها
  const list = [...(cats.data?.items ?? [])].filter((x) => !x.parentId).sort((x, y) => Number(y.count > 0) - Number(x.count > 0)), half = Math.ceil(list.length / 2), bare = items.data && !items.data.items.length && b === BROWSE;
  const header = <View style={{ gap: 18, paddingBottom: 4 }}>
    <View style={{ backgroundColor: c.paper, paddingBottom: 14 }}><View aria-hidden style={{ marginBottom: 8 }}><Awning accent={c.main} h={20} /></View>{!!list.length && <Rail gap={4} items={list.slice(0, half).map((x, i) => [x, list[half + i]] as const)} render={([a, z]) => <View key={a.id} style={{ gap: 12 }}>{[a, z].map((x) => x && <CategoryDot key={x.id} c={x} onPress={() => router.push({ pathname: "/search", params: { cat: x.id } })} />)}</View>} />}</View>
    {!!deals.data?.items.length && <Section title={t("home.deals")} onAll={() => router.push({ pathname: "/search", params: { sale: "1" } })}><ProductRail items={deals.data.items} /></Section>}
    {!!stores.data?.items.length && <View style={{ overflow: "hidden", paddingTop: 12, paddingBottom: 18 }}><Dusk id="home" /><Section color={NIGHT.ink} title={t("home.stores")} onAll={() => router.push("/stores")}><Rail gap={26} items={stores.data.items} render={(s) => <Shopfront key={s.id} night store={s} width={150} place={near && s.location ? distanceText(t, kmBetween(near, s.location)) : countryName(s.country, lang)} onPress={() => router.push(`/s/${s.slug}`)} />} /></Section></View>}
    {!!top.data?.items.length && <Section title={t("home.top")} onAll={() => router.push({ pathname: "/search", params: { sort: "rating" } })}><ProductRail items={top.data.items} /></Section>}
    {!bare && <Section title={t("home.for_you")}><BrowseBar market currency="DZD" value={b} onChange={setB} /></Section>}</View>;
  return <Screen night raw page back={false}
    top={<View style={{ flex: 1, flexDirection: "row", direction: "ltr", justifyContent: rtl ? "flex-end" : "flex-start" }}><Text accessibilityRole="header" style={{ fontFamily: FONT.sign, fontSize: 26, lineHeight: 36, color: "#ffffff" }}>WHSTO <Text style={{ color: "#f5b83d" }}>STORE</Text></Text></View>}
    right={<><IconBtn name="chat" color="#ffffff" label={t("chat.title")} badge={chats.data} onPress={() => router.push("/chats")} /><IconBtn name="bell" color="#ffffff" label={t("nav.notifications")} badge={bell.data} onPress={() => router.push("/notifications")} /></>}>
    <View style={{ backgroundColor: NIGHT.bg, paddingHorizontal: PAD - 4, paddingBottom: 2 }}><Pressable accessibilityRole="search" accessibilityLabel={t("nav.search")} onPress={() => router.push({ pathname: "/search", params: { focus: "1" } })} style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 8, height: 46, borderRadius: 23, backgroundColor: "#ffffff", paddingHorizontal: 16, opacity: pressed ? 0.85 : 1 })}><Icon name="search" size={20} color="#5b34c4" /><Txt color="#5d5475" size={15} numberOfLines={1} style={{ flex: 1 }}>{t("nav.search")}</Txt></Pressable><PlaceButton color={NIGHT.lamp} /></View>
    <Feed of={items} showStore from={near ?? place} header={header} reload={() => Promise.all([cats.reload(), deals.reload(), top.reload(), stores.reload(), bell.reload(), chats.reload()])}
      empty={bare ? <View style={{ alignItems: "center", gap: 14, padding: PAD, paddingVertical: 32 }}><Txt center dim>{t("market.no_products")}</Txt><Btn kind="main" title={t("market.open_store")} onPress={() => router.push("/sell/new")} /></View> : <Empty text={t(near ? "market.no_near" : "market.no_results")} action={t("market.clear")} onAction={() => setB(BROWSE)} />} /></Screen>;
}
