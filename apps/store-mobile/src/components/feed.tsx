import { Image } from "expo-image";
import { router } from "expo-router";
import { useState, type ReactElement, type ReactNode } from "react";
import { ActivityIndicator, FlatList, Pressable, RefreshControl, ScrollView, useWindowDimensions, View } from "react-native";
import { endpoints as E, formatMoney, type PublicCategory, type PublicProduct } from "@whsto/store-api";
import { BROWSE, cardOf, categoryIcon, distanceText, filterCount, join, kmBetween, pick, rangeBad, short, SORT_KEYS, type Browse } from "@whsto/store-shared";
import { store } from "../lib/api";
import { useCart } from "../lib/cart";
import { useAction, type usePages } from "../lib/hooks";
import { useFavorites } from "../lib/favorites";
import { useT } from "../lib/i18n";
import { usePlace } from "../lib/place";
import { PAD, useC } from "../lib/theme";
import { PlaceSheet } from "./places";
import { Btn, Check, Chip, Corner, ErrorNote, Field, HEART, Icon, Load, More, Row, Score, Sheet, Txt, useToast } from "./ui";

type Near = { lat: number; lng: number } | null;
/** بطاقة منتج: صورة كبيرة، ثم السعر أوضح ما فيها. لا تعرض رقماً أو خصماً غير حقيقي */
export function ProductCard({ p, showStore, from, width }: { p: PublicProduct; showStore?: boolean; from?: Near; /** بطاقة في شريط أفقي */ width?: number }) {
  const { t, lang } = useT(), c = useC(), toast = useToast(), { add } = useCart(), { low, varies, off, stock, quick } = cardOf(p), title = pick(p.title, lang), small = !!width, fav = useFavorites(), liked = fav.has(p.id);
  const go = useAction(async () => { try { await add(quick!.id, 1); toast(t("product.added")); } catch { router.push(`/p/${p.id}`); } });
  return <View style={{ width, flex: width ? undefined : 1, backgroundColor: c.card, borderRadius: 12, overflow: "hidden" }}><Pressable accessibilityRole="link" accessibilityLabel={join([title, low && formatMoney(low.price, lang)], lang)} onPress={() => router.push(`/p/${p.id}`)} style={({ pressed }) => ({ flex: 1, opacity: pressed ? 0.85 : 1 })}>
      <View style={{ width: "100%", aspectRatio: 1, backgroundColor: c.street, alignItems: "center", justifyContent: "center" }}>{p.images[0] ? <Image source={p.images[0].url} contentFit="cover" transition={120} recyclingKey={p.id} style={{ width: "100%", height: "100%" }} /> : <Icon name="image" size={34} color={c.dim} />}
        {!stock && <View style={{ position: "absolute", top: 0, bottom: 0, start: 0, end: 0, backgroundColor: "#1b103380", alignItems: "center", justifyContent: "center" }}><Txt w={700} color="#ffffff" size={15}>{t("product.out")}</Txt></View>}
        {!!off && <Corner at="start"><View style={{ backgroundColor: c.gold, borderTopLeftRadius: 8, borderTopRightRadius: 8, paddingHorizontal: 8 }}><Txt size={14} w={700} color="#1b1033">{`\u2066-${off}%\u2069`}</Txt></View></Corner>}</View>
      <View style={{ padding: small ? 8 : 10, gap: 2, paddingBottom: 10 }}><Txt size={14} numberOfLines={small ? 1 : 2} style={{ lineHeight: 21 }}>{title}</Txt>
        {low && <Txt size={small ? 16 : 18} w={700} color={off ? c.bad : c.ink} numberOfLines={1} style={{ lineHeight: small ? 25 : 28 }}>{varies ? t("product.from", { price: formatMoney(low.price, lang) }) : formatMoney(low.price, lang)}</Txt>}
        {!!off && <Txt size={13} dim numberOfLines={1} style={{ textDecorationLine: "line-through", lineHeight: 19 }}>{formatMoney(low!.compareAt!, lang)}</Txt>}
        {!small && (p.rating.count > 0 || p.sold > 0) && <Row style={{ gap: 8 }}><Score value={p.rating.average} />{p.sold > 0 && <Txt size={13} dim>{t("product.sold", { n: short(p.sold) })}</Txt>}</Row>}
        {showStore && !small && <Txt size={13} dim numberOfLines={1} style={{ paddingEnd: quick ? 40 : 0 }}>{join([p.store.name, from && p.store.location && distanceText(t, kmBetween(from, p.store.location))], lang)}</Txt>}</View></Pressable>
    {!small && <View pointerEvents="box-none" style={{ position: "absolute", top: 0, left: 0, right: 0, flexDirection: "row", justifyContent: "flex-end", padding: 6 }}><Pressable accessibilityRole="button" accessibilityLabel={t(liked ? "fav.remove" : "fav.add")} accessibilityState={{ selected: liked }} hitSlop={6} onPress={() => void fav.toggle(p.id)} style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: liked ? "#ffffff" : "#1b103399", alignItems: "center", justifyContent: "center" }}><Icon name="heart" size={18} color={liked ? HEART : "#ffffff"} fill={liked ? HEART : undefined} /></Pressable></View>}
    {quick && !small && <Corner at="end" style={{ padding: 8 }}><Pressable accessibilityRole="button" accessibilityLabel={t("product.quick", { name: title })} disabled={go.busy} onPress={() => void go.run()} hitSlop={6} style={({ pressed }) => ({ width: 36, height: 36, borderRadius: 18, backgroundColor: pressed ? c.main : c.soft, alignItems: "center", justifyContent: "center" })}>{go.busy ? <ActivityIndicator size="small" color={c.main} /> : <Icon name="cart" size={19} color={c.main} />}</Pressable></Corner>}</View>;
}
/** شريط أفقي */
export function Rail<T>({ items, render, gap = 8 }: { items: T[]; render(x: T): ReactNode; gap?: number }) {
  const { rtl } = useT();
  return <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ direction: rtl ? "rtl" : "ltr", flexGrow: 0 }} contentContainerStyle={{ paddingHorizontal: PAD - 4, gap }}>{items.map(render)}</ScrollView>;
}
export const ProductRail = ({ items }: { items: PublicProduct[] }) => <Rail items={items} render={(p) => <ProductCard key={p.id} p={p} width={132} />} />;

type Pages = ReturnType<typeof usePages<{ items: PublicProduct[]; nextCursor: string | null }>>;
/** شبكة لا تنتهي: تحمّل التالي قبل بلوغ النهاية، وترسم ما يظهر على الشاشة فقط */
export function Feed({ of, header, showStore, from, empty, reload, narrow }: { of: Pages; header?: ReactElement; showStore?: boolean; from?: Near; empty: ReactNode; reload?(): Promise<unknown>; /** بجانبه قائمة، فالعمودان أضيق */ narrow?: boolean }) {
  const c = useC(), { rtl } = useT(), { width } = useWindowDimensions(), [pull, setPull] = useState(false), cols = !narrow && width >= 720 ? 4 : !narrow && width >= 540 ? 3 : 2, items = of.data?.items ?? [], gap = 8, blank = (cols - (items.length % cols)) % cols;
  const cells: (PublicProduct | null)[] = [...items, ...Array.from({ length: blank }, () => null)]; // تُكمل الصف الأخير فلا تتمدد بطاقته
  return <FlatList key={cols} data={cells} numColumns={cols} keyExtractor={(p, i) => p?.id ?? `x${i}`} style={{ flex: 1, direction: rtl ? "rtl" : "ltr" }} columnWrapperStyle={{ gap, paddingHorizontal: narrow ? 8 : PAD - 4 }} contentContainerStyle={{ gap, paddingBottom: 32 }} keyboardShouldPersistTaps="handled" initialNumToRender={8} windowSize={9}
    onEndReachedThreshold={1.2} onEndReached={() => { if (!of.moreError) void of.more(); }} refreshControl={<RefreshControl refreshing={pull} onRefresh={() => { setPull(true); void Promise.all([of.reload(), reload?.()]).finally(() => setPull(false)); }} tintColor={c.main} colors={[c.main]} />}
    ListHeaderComponent={header} ListEmptyComponent={<Load of={of}>{() => empty}</Load>} ListFooterComponent={items.length ? of.moreError ? <More of={of} /> : of.busy ? <ActivityIndicator color={c.main} style={{ marginVertical: 20 }} /> : undefined : undefined}
    renderItem={({ item: p }) => (p ? <ProductCard p={p} showStore={showStore} from={from} /> : <View style={{ flex: 1 }} />)} />;
}

/** شرائح الترتيب وزر التصفية */
export function BrowseBar({ value: b, onChange, currency, market }: { value: Browse; onChange(b: Browse): void; currency: string; /** في السوق: الأقرب متاح، والسعر بعملة واحدة */ market?: boolean }) {
  const { t } = useT(), { place } = usePlace(), [open, setOpen] = useState(false), [asking, setAsking] = useState(false), n = filterCount(b);
  return <><Rail items={["filter" as const, ...SORT_KEYS.filter((k) => market || k !== "near")]} render={(k) => (k === "filter" ? <Chip key={k} icon="filter" title={n ? t("filter.on", { n }) : t("filter.title")} on={n > 0} onPress={() => setOpen(true)} /> : <Chip key={k} title={t(`sort.${k}`)} on={b.sort === k} onPress={() => (k === "near" && !place ? setAsking(true) : onChange({ ...b, sort: k }))} />)} />
    {open && <FilterSheet b={b} currency={currency} market={market} close={() => setOpen(false)} done={(x) => { setOpen(false); onChange(x); }} />}{asking && <PlaceSheet close={() => setAsking(false)} done={() => onChange({ ...b, sort: "near" })} />}</>;
}
function FilterSheet({ b, currency, market, close, done }: { b: Browse; currency: string; market?: boolean; close(): void; done(b: Browse): void }) {
  const { t } = useT(), [f, set] = useState(b), bad = rangeBad(f), num = (k: "min" | "max") => <View style={{ flex: 1 }}><Field label={t(`filter.${k}`, { currency })} ltr keyboardType="decimal-pad" maxLength={12} value={f[k]} onChangeText={(v) => set({ ...f, [k]: v })} /></View>;
  return <Sheet title={t("filter.title")} close={close}><View style={{ flexDirection: "row", gap: 12 }}>{num("min")}{num("max")}</View>{market && <Txt size={13} dim>{t("filter.currency", { currency })}</Txt>}{bad && <ErrorNote error="price_range" />}
    <View>{(["sale", "stock", "stars"] as const).map((k) => <Check key={k} label={t(`filter.${k}`)} checked={f[k]} onChange={(v) => set({ ...f, [k]: v })} />)}</View>
    <Btn kind="main" title={t("filter.apply")} disabled={bad} onPress={() => done(f)} /><Btn title={t("filter.clear")} onPress={() => done({ ...BROWSE, sort: b.sort })} /></Sheet>;
}

/** دائرة تصنيف: صورة أحدث منتج فيه، وإلا رسمه */
export function CategoryDot({ c: x, size = 62, onPress, on }: { c: PublicCategory; size?: number; onPress(): void; on?: boolean }) {
  const { lang } = useT(), c = useC();
  return <Pressable accessibilityRole="link" accessibilityState={{ selected: !!on }} accessibilityLabel={pick(x.name, lang)} onPress={onPress} style={({ pressed }) => ({ width: size + 16, alignItems: "center", gap: 4, opacity: pressed ? 0.7 : 1 })}>
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: c.street, alignItems: "center", justifyContent: "center", overflow: "hidden" }}>{x.image ? <Image source={x.image} contentFit="cover" style={{ width: size, height: size }} /> : <Icon path={categoryIcon(x.slug)} size={size * 0.48} color={c.main} />}</View>
    <Txt size={12} center numberOfLines={2} style={{ lineHeight: 17 }}>{pick(x.name, lang)}</Txt></Pressable>;
}
export const loadCategories = () => store.call(E.categories, {});
