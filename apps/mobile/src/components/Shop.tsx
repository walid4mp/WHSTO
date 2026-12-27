import { useEffect, useState, type ReactNode } from "react";
import { Linking, Pressable, View, type ViewStyle } from "react-native";
import { Image } from "expo-image";
import { hasShopLink, shopCard, shopLink, shopText, type ShopProduct, type ShopStore } from "@whsto/i18n";
import { abs, api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useI18n } from "../lib/i18n";
import { C, FONT, G, R, S, glow } from "../lib/theme";
import { Icon } from "./Icon";
import { Gradient, Txt, useToast } from "./ui";

/** وصل WHSTO SOCIAL بالمتجر. إن كان المتجر متوقفاً في الخادم لا يظهر شيء */
let url: string | null | undefined, asking: Promise<void> | null = null;
const ask = () => (asking ??= api<{ webUrl: string }>("/store/config").then((r) => { url = r.webUrl; }, () => { asking = null; }));
function useShopUrl(on = true) {
  const [v, set] = useState(url);
  useEffect(() => { let live = true; if (on && !url) void ask().then(() => live && set(url)); return () => { live = false; }; }, [on]);
  return v ?? null;
}
/** يفتح المتجر ومعه رمز دخول لمرة واحدة، فلا يسجل المستخدم دخوله من جديد */
function useOpenShop() {
  const { user } = useAuth(), { locale } = useI18n(), toast = useToast();
  return async (href: string) => {
    const code = user ? await api<{ code: string }>("/store/me/handoff", { method: "POST", body: {} }).then((r) => r.code, () => null) : null;
    await Linking.openURL(href + (code ? `#wh=${code}` : "")).catch(() => toast(shopText(locale, "noOpen")));
  };
}
/** مربع «المتجر» في مركز الاستكشاف، بعرض الشاشة */
export function ShopTile() {
  const { locale } = useI18n(), u = useShopUrl(), open = useOpenShop();
  if (!u) return null;
  return <Pressable onPress={() => void open(`${u}/`)} accessibilityRole="link" accessibilityLabel={shopText(locale, "store")} testID="nav-store" style={({ pressed }) => ({ width: "100%", transform: [{ scale: pressed ? 0.98 : 1 }] })}>
    <Gradient colors={G.gold} style={[{ borderRadius: R.lg, padding: S(2), flexDirection: "row", alignItems: "center", gap: S(1.5) }, glow(C.gold, 12, 0.35)]}>
      <View style={{ width: 46, height: 46, borderRadius: 23, backgroundColor: "#1b1033", alignItems: "center", justifyContent: "center" }}><Icon name="store" size={24} color="#fff" /></View>
      <View style={{ flex: 1 }}><Txt variant="bold" style={{ color: "#1b1033", fontSize: 18 }}>{shopText(locale, "store")}</Txt><Txt style={{ color: "#1b1033" }}>{shopText(locale, "storeHint")}</Txt></View>
    </Gradient></Pressable>;
}
const box = (): ViewStyle => ({ borderRadius: R.lg, borderWidth: 1, borderColor: C.border, backgroundColor: C.surface2, overflow: "hidden" });
/** زر «زيارة المتجر» في الملف الشخصي */
export function ProfileShops({ userId }: { userId: string }) {
  const { locale } = useI18n(), u = useShopUrl(), open = useOpenShop(), [items, set] = useState<ShopStore[]>([]);
  useEffect(() => { let live = true; if (u) api<{ items: ShopStore[] }>(`/store/owners/${userId}/stores`).then((r) => live && set(r.items), () => {}); return () => { live = false; }; }, [u, userId]);
  return <>{items.map((s) => <Pressable key={s.id} onPress={() => void open(`${u}/s/${s.slug}`)} accessibilityRole="link" accessibilityLabel={`${shopText(locale, "visit")} ${s.name}`} testID="profile-store" style={[box(), { flexDirection: "row", alignItems: "center", gap: S(1.5), padding: S(1), minHeight: 56 }]}>
    {s.logoUrl ? <Image source={{ uri: abs(s.logoUrl) }} style={{ width: 40, height: 40, borderRadius: 10 }} contentFit="cover" /> : <View style={{ width: 40, height: 40, borderRadius: 10, backgroundColor: C.surface, alignItems: "center", justifyContent: "center" }}><Icon name="store" size={22} color={C.gold} /></View>}
    <Txt variant="bold" numberOfLines={1} style={{ flex: 1 }}>{s.name}</Txt><Txt style={{ color: C.blue, fontFamily: FONT.bold }}>{shopText(locale, "visit")}</Txt></Pressable>)}</>;
}

const cards = new Map<string, Promise<ShopProduct | null>>();
const load = (id: string) => { let c = cards.get(id); if (!c) { c = api<{ product: ShopProduct }>(`/store/products/${id}`).then((r) => r.product, (e) => { if (e?.status !== 404) cards.delete(id); return null; }); cards.set(id, c); } return c; };
/** رابط منتج من المتجر داخل المنشور يظهر بطاقة بصورته وسعره الحالي بدل الرابط */
export function WithProduct({ text, children }: { text: string; children: (text: string) => ReactNode }) {
  const has = hasShopLink(text), u = useShopUrl(has), l = has ? shopLink(text, u) : null;
  return l ? <>{l.text ? children(l.text) : null}<ProductCard id={l.id} url={l.url} /></> : <>{children(text)}</>;
}
function ProductCard({ id, url }: { id: string; url: string }) {
  const { locale } = useI18n(), open = useOpenShop(), [p, set] = useState<ShopProduct | null>();
  useEffect(() => { let live = true; void load(id).then((x) => live && set(x)); return () => { live = false; }; }, [id]);
  if (p === undefined) return <View style={[box(), { height: 132, opacity: 0.5 }]} />;
  if (!p) return <View style={[box(), { padding: S(1.5) }]}><Txt variant="muted">{shopText(locale, "gone")}</Txt></View>;
  const c = shopCard(p, locale);
  return <Pressable onPress={() => void open(url)} accessibilityRole="link" accessibilityLabel={`${c.title} ${c.price}`} testID="shop-card" style={[box(), { flexDirection: "row", minHeight: 132 }]}>
    {!!c.image && <Image source={{ uri: abs(c.image) }} style={{ width: 120, alignSelf: "stretch" }} contentFit="cover" />}
    <View style={{ flex: 1, padding: S(1.5), gap: 4 }}><Txt variant="bold" numberOfLines={2}>{c.title}</Txt>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "baseline", gap: 8 }}><Txt style={{ fontFamily: FONT.bold, fontSize: 18 }}>{c.price}</Txt>{!!c.was && <Txt variant="faint" style={{ textDecorationLine: "line-through" }}>{c.was}</Txt>}{c.out && <Txt variant="faint">{shopText(locale, "out")}</Txt>}</View>
      <Txt variant="faint" numberOfLines={1}>{shopText(locale, "from", { store: c.store })}</Txt><Txt style={{ color: C.blue, fontFamily: FONT.bold, marginTop: "auto" }}>{shopText(locale, "view")}</Txt></View></Pressable>;
}
