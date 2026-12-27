import { useEffect, useState } from "react";
import { Tabs } from "expo-router/tabs";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useI18n } from "../../lib/i18n";
import { api } from "../../lib/api";
import { getSocket } from "../../lib/realtime";
import { tabPressed } from "../../lib/tabRefresh";
import { Icon } from "../../components/Icon";
import { Appear, Pop } from "../../components/motion";
import { View } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { C, FONT, G, glow } from "../../lib/theme";

export default function TabsLayout() {
  const { t, rtl } = useI18n();
  const ins = useSafeAreaInsets();
  const [unreadMsgs, setUnreadMsgs] = useState(0);
  useEffect(() => {
    const refresh = () => api<{ items: { unread: number }[] }>("/conversations").then((r) => setUnreadMsgs(r.items.reduce((s, c) => s + (c.unread || 0), 0))).catch(() => {});
    refresh();
    const s = getSocket();
    s?.on("message:new", refresh);
    return () => { s?.off("message:new", refresh); };
  }, []);
  // الأيقونة النشطة ترتد بنابض خفيف عند الانتقال إليها، والنقطة المضيئة تظهر بتكبير ناعم.
  // شريط التبويب يرسم كل أيقونة مرتين (نشطة وغير نشطة) ويبدّل ظهورهما فقط، فلا تتغير «focused» داخل النسخة نفسها؛
  // لذلك نتتبع التبويب المفتوح بأنفسنا من حدث التركيز.
  const [activeTab, setActiveTab] = useState("index");
  const icon = (name: string, route: string) => function TabIcon({ color, focused }: { color: unknown; focused: boolean }) {
    const on = activeTab === route;
    return (
      <View style={{ alignItems: "center" }}>
        <Pop active={on} on="activate">
          <Icon name={name} color={focused ? C.violet : String(color)} fill={focused && name !== "reels"} />
        </Pop>
        {focused && on && <Appear kind="zoom" style={{ position: "absolute", bottom: -8 }}><View style={{ width: 5, height: 5, borderRadius: 3, backgroundColor: C.violet, ...glow(C.violet, 6, 0.9) }} /></Appear>}
      </View>
    );
  };
  // زر الإنشاء في المنتصف: دائرة متدرجة بنفسجية مضيئة كما في التصميم المرجعي
  const CreateIcon = () => (
    <LinearGradient colors={G.primary} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ width: 52, height: 52, borderRadius: 26, alignItems: "center", justifyContent: "center", marginTop: -18, borderWidth: 3, borderColor: C.bg, ...glow(C.purple, 16, 0.7) }}>
      <Icon name="plus" color="#fff" size={26} />
    </LinearGradient>
  );
  return (
    <Tabs screenListeners={({ route }) => ({ focus: () => setActiveTab(route.name), tabPress: () => { tabPressed(route.name); } })} screenOptions={{
      headerShown: false,
      tabBarActiveTintColor: C.violet,
      tabBarInactiveTintColor: C.muted,
      // ارتفاع كافٍ للحروف العربية (لا قص للتسميات) + المنطقة الآمنة السفلية
      tabBarStyle: { backgroundColor: C.bgElevated, borderTopColor: C.border, borderTopWidth: 1, direction: rtl ? "rtl" : "ltr", height: 68 + ins.bottom, paddingTop: 4, paddingBottom: Math.max(ins.bottom, 4) },
      sceneStyle: { backgroundColor: C.bg },
      tabBarLabelStyle: { fontSize: 11, lineHeight: 16, fontFamily: FONT.semibold, marginTop: 2 },
    }}>
      <Tabs.Screen name="index" options={{ title: t("nav.home"), tabBarIcon: icon("home", "index") }} />
      <Tabs.Screen name="reels" options={{ title: t("nav.reels"), tabBarIcon: icon("reels", "reels") }} />
      <Tabs.Screen name="create" options={{ title: t("nav.create"), tabBarIcon: CreateIcon, tabBarLabel: () => null, tabBarAccessibilityLabel: t("nav.create") }} />
      <Tabs.Screen name="messages" options={{ title: t("nav.messages"), tabBarIcon: icon("chat", "messages"), tabBarBadge: unreadMsgs || undefined, tabBarBadgeStyle: { backgroundColor: C.pink, fontFamily: FONT.bold } }} />
      <Tabs.Screen name="profile" options={{ title: t("mobile.tabProfile"), tabBarIcon: icon("user", "profile") }} />
    </Tabs>
  );
}
