import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Share, View } from "react-native";
import { endpoints as E } from "@whsto/store-api";
import { isGone, pick } from "@whsto/store-shared";
import { ProductGrid, Report } from "../../components/shop";
import { Shopfront } from "../../components/Shopfront";
import { Empty, H, LinkTxt, Load, More, Row, Screen, SearchBox, Txt } from "../../components/ui";
import { store } from "../../lib/api";
import { WEB_URL } from "../../lib/config";
import { useLoad, usePages } from "../../lib/hooks";
import { countryName, useT } from "../../lib/i18n";
import { PAD, useC } from "../../lib/theme";

export default function StorePage() {
  // المتجر الذي غيّر رابطه: الخادم يعيده بالرابط القديم أيضاً
  const { slug } = useLocalSearchParams<{ slug: string }>(), { t, lang } = useT(), c = useC(), [q, setQ] = useState(""), [typed, setTyped] = useState(""), l = useLoad(slug, () => store.call(E.storeBySlug, { params: { slug } }));
  const items = usePages(`${slug}|${q}`, (cursor) => store.call(E.storeProducts, { params: { slug: l.data?.movedTo ?? slug }, query: { q: q || undefined, cursor, limit: 24 } })), s = l.data?.store;
  if (isGone(l.error)) return <Screen><Empty text={t("store.gone")} action={t("c.go_market")} onAction={() => router.dismissTo("/")} /></Screen>;
  return <Screen flush title={s?.name} of={{ reload: () => Promise.all([l.reload(), items.reload()]) }}><Load of={l}>{({ store: s }) => <><View style={{ backgroundColor: c.street, paddingHorizontal: 28, paddingVertical: 20 }}><Shopfront store={s} place={countryName(s.country, lang)} /></View>
    <View style={{ paddingHorizontal: PAD, gap: 16 }}>{!!pick(s.description, lang, s.defaultLocale) && <Txt>{pick(s.description, lang, s.defaultLocale)}</Txt>}<H>{t("store.products")}</H><SearchBox label={t("store.search")} value={typed} onChange={(v) => { setTyped(v); if (!v) setQ(""); }} onGo={() => setQ(typed.trim())} />
      <Load of={items}>{(d) => d.items.length ? <ProductGrid items={d.items} /> : <Empty text={t(q ? "market.no_results" : "store.empty")} />}</Load><More of={items} /><Row style={{ gap: 24 }}><LinkTxt onPress={() => void Share.share({ message: `${s.name}\n${WEB_URL}/s/${s.slug}` }).catch(() => {})}>{t("c.share")}</LinkTxt><Report label={t("report.store")} storeId={s.id} /></Row></View></>}</Load></Screen>;
}
