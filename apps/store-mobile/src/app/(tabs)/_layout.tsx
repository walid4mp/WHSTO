import { Tabs } from "expo-router/tabs";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Icon, Txt, type IconName } from "../../components/ui";
import { useCart } from "../../lib/cart";
import { useT } from "../../lib/i18n";
import { FONT, useC } from "../../lib/theme";

const icon = (name: IconName) => function TabIcon({ color }: { color: unknown }) { return <Icon name={name} color={String(color)} />; };
const icons = { index: icon("street"), categories: icon("grid"), cart: icon("cart"), orders: icon("box"), account: icon("user") };
/** المكتبة تقص أسفل السطر فتضيع نقاط الياء */
const Label = ({ color, children }: { color: unknown; children: string }) => <Txt size={12} w={500} color={String(color)} center numberOfLines={1} style={{ lineHeight: 26, flexShrink: 0 }}>{children}</Txt>;
export default function TabsLayout() {
  const { t, rtl } = useT(), c = useC(), ins = useSafeAreaInsets(), { count } = useCart();
  return <Tabs screenOptions={{ headerShown: false, tabBarActiveTintColor: c.main, tabBarInactiveTintColor: c.dim, sceneStyle: { backgroundColor: c.page }, tabBarLabel: Label, tabBarStyle: { backgroundColor: c.paper, borderTopColor: c.line, direction: rtl ? "rtl" : "ltr", height: 64 + ins.bottom, paddingTop: 2, paddingBottom: Math.max(ins.bottom, 2) } }}>
    <Tabs.Screen name="index" options={{ title: t("nav.main"), tabBarIcon: icons.index }} />
    <Tabs.Screen name="categories" options={{ title: t("nav.cats"), tabBarIcon: icons.categories }} />
    <Tabs.Screen name="cart" options={{ title: t("nav.cart_short"), tabBarIcon: icons.cart, tabBarBadge: count || undefined, tabBarBadgeStyle: { backgroundColor: c.gold, color: "#1b1033", fontFamily: FONT[700] } }} />
    <Tabs.Screen name="orders" options={{ title: t("nav.orders"), tabBarIcon: icons.orders }} />
    <Tabs.Screen name="account" options={{ title: t("nav.me"), tabBarIcon: icons.account }} /></Tabs>;
}
