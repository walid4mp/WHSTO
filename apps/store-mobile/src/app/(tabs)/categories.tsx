import { router } from "expo-router";
import { useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { endpoints as E, type PublicCategory } from "@whsto/store-api";
import { BROWSE, browseQuery, categoryIcon, pick } from "@whsto/store-shared";
import { BrowseBar, CategoryDot, Feed, loadCategories } from "../../components/feed";
import { Btn, Icon, IconBtn, Load, Screen, Txt } from "../../components/ui";
import { store } from "../../lib/api";
import { useLoad, usePages } from "../../lib/hooks";
import { useT } from "../../lib/i18n";
import { usePlace } from "../../lib/place";
import { useC } from "../../lib/theme";

/** القائمة على الجانب والمنتجات أمامها، فينتقل المتسوق بين التصنيفات بلا رجوع */
export default function Categories() {
  const { t, lang } = useT(), c = useC(), l = useLoad("cats", loadCategories, true), [picked, setPicked] = useState(""), all = l.data?.items ?? [], roots = all.filter((x) => !x.parentId), cur = roots.find((x) => x.id === picked) ?? roots.find((x) => x.count) ?? roots[0];
  return <Screen raw page back={false} title={t("nav.cats")} right={<IconBtn name="search" label={t("nav.search")} onPress={() => router.push({ pathname: "/search", params: { focus: "1" } })} />}><Load of={l}>{() => <View style={{ flex: 1, flexDirection: "row" }}>
    <ScrollView showsVerticalScrollIndicator={false} style={{ width: 92, flexGrow: 0, flexShrink: 0, backgroundColor: c.street }}>{roots.map((x) => { const on = x.id === cur?.id; return <Pressable key={x.id} accessibilityRole="tab" accessibilityState={{ selected: on }} onPress={() => setPicked(x.id)} style={{ minHeight: 78, alignItems: "center", justifyContent: "center", gap: 4, paddingHorizontal: 6, paddingVertical: 8, backgroundColor: on ? c.page : "transparent", borderStartWidth: 4, borderStartColor: on ? c.main : "transparent" }}><Icon path={categoryIcon(x.slug)} size={26} color={on ? c.main : c.dim} /><Txt size={12} w={on ? 700 : 400} center numberOfLines={2} color={on ? c.ink : c.dim} style={{ lineHeight: 17 }}>{pick(x.name, lang)}</Txt></Pressable>; })}</ScrollView>
    <View style={{ flex: 1 }}>{cur && <Shelf key={cur.id} c={cur} kids={all.filter((x) => x.parentId === cur.id)} />}</View></View>}</Load></Screen>;
}
function Shelf({ c: x, kids }: { c: PublicCategory; kids: PublicCategory[] }) {
  const { t, lang } = useT(), { place } = usePlace(), [b, setB] = useState(BROWSE), q = browseQuery(b, "DZD", b.sort === "near" ? place : null);
  const items = usePages(JSON.stringify([x.id, q]), (cursor) => store.call(E.marketplaceProducts, { query: { ...q, categoryId: x.id, cursor, limit: 20 } }));
  return <Feed narrow of={items} from={place} header={<View style={{ gap: 12, paddingVertical: 10 }}>{!!kids.length && <View style={{ flexDirection: "row", flexWrap: "wrap", rowGap: 10, paddingHorizontal: 4 }}>{kids.map((k) => <CategoryDot key={k.id} c={k} size={54} onPress={() => router.push({ pathname: "/search", params: { cat: k.id } })} />)}</View>}<BrowseBar market currency="DZD" value={b} onChange={setB} /></View>}
    empty={<View style={{ alignItems: "center", gap: 14, padding: 20, paddingTop: 48 }}><Icon path={categoryIcon(x.slug)} size={52} /><Txt center dim>{t(b === BROWSE ? "cats.empty" : "market.no_results")}</Txt>{b !== BROWSE && <Btn title={t("market.clear")} onPress={() => setB(BROWSE)} />}<Txt center size={13} dim>{pick(x.name, lang)}</Txt></View>} />;
}
