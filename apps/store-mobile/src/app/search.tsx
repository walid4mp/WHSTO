import { useLocalSearchParams } from "expo-router";
import { useEffect, useRef, useState, type ComponentRef } from "react";
import { TextInput, View } from "react-native";
import { endpoints as E, SORTS, type Sort } from "@whsto/store-api";
import { BROWSE, browseQuery, categoryIcon, pick, rough, type Browse } from "@whsto/store-shared";
import { BrowseBar, Feed, loadCategories, Rail } from "../components/feed";
import { StoreLine } from "../components/shop";
import { Chip, Empty, Icon, IconBtn, Load, Screen, Section, Select, Txt, useOptions } from "../components/ui";
import { store } from "../lib/api";
import { useLoad, usePages } from "../lib/hooks";
import { countries, useT } from "../lib/i18n";
import { usePlace } from "../lib/place";
import { kv } from "../lib/storage";
import { FONT, PAD, useC } from "../lib/theme";

const K = "whsto.store.recent";
/** البحث وتصفح تصنيف أو تخفيضات: شاشة واحدة بالأدوات نفسها */
export default function Search() {
  const p = useLocalSearchParams<{ q?: string; cat?: string; sort?: string; sale?: string; focus?: string }>(), { t, lang, rtl } = useT(), c = useC(), box = useRef<ComponentRef<typeof TextInput>>(null), { place } = usePlace();
  const [typed, setTyped] = useState(p.q ?? ""), [q, setQ] = useState(p.q ?? ""), [cat, setCat] = useState(p.cat ?? ""), [country, setCountry] = useState(""), [b, setB] = useState<Browse>({ ...BROWSE, sort: SORTS.includes(p.sort as Sort) ? p.sort as Sort : "new", sale: p.sale === "1" }), [started, setStarted] = useState(p.focus !== "1"), [recent, setRecent] = useState<string[]>([]);
  const cats = useLoad("cats", loadCategories), open = cats.data?.items ?? [], cur = open.find((x) => x.id === cat), near = b.sort === "near" ? place : null, f = { ...browseQuery(b, "DZD", near && rough(near)), q: q || undefined, categoryId: cat || undefined, country: country || undefined };
  const items = usePages(started ? JSON.stringify(f) : "idle", async (cursor) => (started ? store.call(E.marketplaceProducts, { query: { ...f, cursor, limit: 20 } }) : { items: [], nextCursor: null })), stores = useLoad(`s${q}|${country}`, async () => (q ? (await store.call(E.marketplaceStores, { query: { q, country: country || undefined, limit: 6 } })).items : []));
  useEffect(() => { void kv.get(K).then((s) => setRecent(JSON.parse(s ?? "[]") as string[])).catch(() => {}); if (p.focus === "1") { const x = setTimeout(() => box.current?.focus(), 350); return () => clearTimeout(x); } }, [p.focus]);
  const go = (s: string) => { const v = s.trim(); setTyped(v); setQ(v); setStarted(true); box.current?.blur(); if (v) { const next = [v, ...recent.filter((x) => x !== v)].slice(0, 8); setRecent(next); kv.set(K, JSON.stringify(next)).catch(() => {}); } };
  const list = useOptions(() => countries(lang), lang), clear = () => { setTyped(""); setQ(""); setCat(""); setCountry(""); setB(BROWSE); };
  return <Screen raw page top={<View style={{ flex: 1, flexDirection: "row", alignItems: "center", height: 44, borderRadius: 22, borderWidth: 1.5, borderColor: c.main, paddingStart: 14 }}><TextInput ref={box} accessibilityLabel={t("nav.search")} placeholder={cur ? pick(cur.name, lang) : t("nav.search")} placeholderTextColor={c.dim} value={typed} onChangeText={(v) => { setTyped(v); if (!v) setQ(""); }} onSubmitEditing={() => go(typed)} returnKeyType="search" maxLength={100} style={{ flex: 1, minWidth: 0, height: 42, color: c.ink, fontFamily: FONT[400], fontSize: 16, textAlign: rtl ? "right" : "left" }} /><IconBtn name="search" color={c.main} label={t("nav.search_go")} onPress={() => go(typed)} /></View>}>
    {!started ? <View style={{ padding: PAD, gap: 18 }}>{!!recent.length && <View style={{ gap: 10 }}><View style={{ flexDirection: "row", alignItems: "center" }}><Txt w={700} style={{ flex: 1 }}>{t("search.recent")}</Txt><IconBtn name="trash" color={c.dim} label={t("filter.clear")} onPress={() => { setRecent([]); kv.del(K).catch(() => {}); }} /></View><View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>{recent.map((x) => <Chip key={x} title={x} onPress={() => go(x)} />)}</View></View>}
        <Txt w={700}>{t("nav.cats")}</Txt><View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>{open.filter((x) => !x.parentId).map((x) => <Chip key={x.id} path={categoryIcon(x.slug)} title={pick(x.name, lang)} onPress={() => { setCat(x.id); setStarted(true); box.current?.blur(); }} />)}</View></View>
      : <Feed of={items} showStore from={near ?? place} reload={() => Promise.all([cats.reload(), stores.reload()])}
        header={<View style={{ gap: 12, paddingVertical: 12 }}><BrowseBar market currency="DZD" value={b} onChange={setB} />
          <Rail items={["country", ...(cur ? [cur.id] : []), ...open.filter((x) => (cur ? x.parentId === cur.id : !x.parentId && x.count > 0)).map((x) => x.id)]} render={(id) => { if (id === "country") return <View key={id} style={{ maxWidth: 170 }}><Select compact label={t("market.country")} value={country} onChange={setCountry} empty={t("market.everywhere")} options={list} /></View>; const x = open.find((y) => y.id === id)!; return <Chip key={id} on={id === cat} title={pick(x.name, lang)} path={categoryIcon(x.slug)} onPress={() => setCat(id === cat ? "" : id)} />; }} />
          <Load of={{ ...stores, error: undefined }}>{(s) => s.length ? <Section title={t("search.stores")}><View style={{ marginHorizontal: PAD - 4, backgroundColor: c.card, borderRadius: 12, paddingHorizontal: 12 }}>{s.map((x) => <StoreLine key={x.id} s={x} from={place} />)}</View></Section> : null}</Load>
          {!!q && <Txt w={700} style={{ paddingHorizontal: PAD - 4 }}>{t("market.results", { q })}</Txt>}</View>}
        empty={<View style={{ alignItems: "center", paddingTop: 24 }}><Icon path={categoryIcon(cur?.slug ?? "other")} size={48} color={c.dim} /><Empty text={t(near ? "market.no_near" : cat && !q && !country && b === BROWSE ? "cats.empty" : "market.no_results")} action={t("market.clear")} onAction={clear} /></View>} />}</Screen>;
}
