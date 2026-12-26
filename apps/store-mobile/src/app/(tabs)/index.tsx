import { router } from "expo-router";
import { useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { endpoints as E } from "@whsto/store-api";
import { pick } from "@whsto/store-shared";
import { ProductGrid } from "../../components/shop";
import { Shopfront } from "../../components/Shopfront";
import { Btn, Empty, H, IconBtn, Load, More, Row, Screen, SearchBox, Select, Txt, useOptions } from "../../components/ui";
import { store } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { useLoad, usePages } from "../../lib/hooks";
import { countries, countryName, useT } from "../../lib/i18n";
import { FONT, PAD, useC } from "../../lib/theme";

export default function Market() {
  const { t, lang, rtl } = useT(), c = useC(), { me } = useAuth(), [typed, setTyped] = useState(""), [q, setQ] = useState(""), [cat, setCat] = useState(""), [country, setCountry] = useState("");
  const f = { q: q || undefined, country: country || undefined }, cats = useLoad("cats", () => store.call(E.categories, {}));
  const stores = usePages(JSON.stringify(["s", q, country]), (cursor) => store.call(E.marketplaceStores, { query: { ...f, cursor, limit: 12 } }));
  const items = usePages(JSON.stringify(["p", q, country, cat]), (cursor) => store.call(E.marketplaceProducts, { query: { ...f, categoryId: cat || undefined, cursor, limit: 24 } }));
  const bell = useLoad(`bell${me?.id}`, async () => (me ? (await store.call(E.notifications, { query: { limit: 1 } })).unread : 0), true);
  const list = useOptions(() => countries(lang), lang), filtered = !!(q || country || cat), clear = () => { setQ(""); setTyped(""); setCat(""); setCountry(""); };
  return <Screen flush back={false} of={{ reload: () => Promise.all([cats.reload(), stores.reload(), items.reload(), bell.reload()]) }}
    top={<View style={{ flex: 1, flexDirection: "row", direction: "ltr", justifyContent: rtl ? "flex-end" : "flex-start", order: 0 } as object}><Text accessibilityRole="header" style={{ fontFamily: FONT.sign, fontSize: 26, lineHeight: 36, color: c.ink }}>WHSTO <Text style={{ color: c.main }}>STORE</Text></Text></View>}
    right={<IconBtn name="bell" label={t("nav.notifications")} badge={bell.data} onPress={() => router.push("/notifications")} />}>
    <View style={{ paddingHorizontal: PAD, paddingTop: 4 }}><SearchBox label={t("nav.search")} value={typed} onChange={(v) => { setTyped(v); if (!v) setQ(""); }} onGo={() => setQ(typed.trim())} /></View>
    <View style={{ backgroundColor: c.street, paddingVertical: 18, gap: 16 }}><Txt size={20} w={700} style={{ paddingHorizontal: PAD }}>{q ? t("market.results", { q }) : t("market.lead")}</Txt>
      <Load of={stores}>{(d) => d.items.length ? <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ direction: rtl ? "rtl" : "ltr" }} contentContainerStyle={{ paddingHorizontal: PAD + 8, gap: 28, alignItems: "flex-end" }}>
          {d.items.map((s) => <Shopfront key={s.id} store={s} width={190} place={countryName(s.country, lang)} onPress={() => router.push(`/s/${s.slug}`)} />)}{d.nextCursor && <Btn title={t("c.more")} busy={stores.busy} onPress={() => void stores.more()} style={{ alignSelf: "center" }} />}</ScrollView>
        : <View style={{ paddingHorizontal: PAD + 8, gap: 16, alignItems: "center" }}>{!filtered && <Shopfront width={200} store={{ slug: "x", name: t("sell.name_sample"), theme: { template: "classic", accent: "#5b34c4" }, logoUrl: null, coverUrl: null }} />}<Txt center>{t("market.no_stores")}</Txt>{!filtered && <Btn kind="main" title={t("market.open_store")} onPress={() => router.push("/sell/new")} />}</View>}</Load></View>
    <View style={{ paddingHorizontal: PAD, gap: 14 }}><H>{t("market.products")}</H>
      <Row>{!!cats.data?.items.length && <Select compact label={t("prod.category")} value={cat} onChange={setCat} empty={t("market.all")} options={cats.data.items.map((x) => ({ value: x.id, label: pick(x.name, lang) }))} />}<Select compact label={t("market.country")} value={country} onChange={setCountry} empty={t("market.everywhere")} options={list} /></Row>
      <Load of={items}>{(d) => d.items.length ? <ProductGrid items={d.items} showStore /> : <Empty text={t(filtered ? "market.no_results" : "market.no_products")} action={filtered ? t("market.clear") : undefined} onAction={clear} />}</Load><More of={items} /></View>
  </Screen>;
}
