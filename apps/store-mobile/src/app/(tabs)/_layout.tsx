import { Tabs } from "expo-router/tabs";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Icon, Txt, type IconName } from "../../components/ui";
import { useAuth } from "../../lib/auth";
import { useT } from "../../lib/i18n";
import { FONT, useC } from "../../lib/theme";

const icon = (name: IconName) => function TabIcon({ color }: { color: unknown }) { return <Icon name={name} color={String(color)} />; };
const icons = { index: icon("street"), cart: icon("cart"), orders: icon("box"), sell: icon("shop"), account: icon("user") };
/** المكتبة تقص أسفل السطر فتضيع نقاط الياء */
const Label = ({ color, children }: { color: unknown; children: string }) => <Txt size={12} w={500} color={String(color)} center numberOfLines={1} style={{ lineHeight: 26, flexShrink: 0 }}>{children}</Txt>;
export default function TabsLayout() {
  const { t, rtl } = useT(), c = useC(), ins = useSafeAreaInsets(), { me, count } = useAuth();
  return <Tabs screenOptions={{ headerShown: false, tabBarActiveTintColor: c.main, tabBarInactiveTintColor: c.dim, sceneStyle: { backgroundColor: c.paper }, tabBarLabel: Label, tabBarStyle: { backgroundColor: c.paper, borderTopColor: c.line, direction: rtl ? "rtl" : "ltr", height: 76 + ins.bottom, paddingTop: 4, paddingBottom: Math.max(ins.bottom, 4) } }}>
    <Tabs.Screen name="index" options={{ title: t("nav.home"), tabBarIcon: icons.index }} />
    <Tabs.Screen name="cart" options={{ title: t("nav.cart"), tabBarIcon: icons.cart, tabBarBadge: (me && count) || undefined, tabBarBadgeStyle: { backgroundColor: c.gold, color: "#1b1033", fontFamily: FONT[700] } }} />
    <Tabs.Screen name="orders" options={{ title: t("nav.orders"), tabBarIcon: icons.orders }} />
    <Tabs.Screen name="sell" options={{ title: t("nav.stores"), tabBarIcon: icons.sell }} />
    <Tabs.Screen name="account" options={{ title: t("nav.me"), tabBarIcon: icons.account }} /></Tabs>;
}
