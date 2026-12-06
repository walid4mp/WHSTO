import { useEffect, useState } from "react";
import { Tabs } from "expo-router/tabs";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useI18n } from "../../lib/i18n";
import { api } from "../../lib/api";
import { getSocket } from "../../lib/realtime";
import { Icon } from "../../components/Icon";
import { C } from "../../lib/theme";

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
  const icon = (name: string) => function TabIcon({ color, focused }: { color: unknown; focused: boolean }) { return <Icon name={name} color={String(color)} fill={focused && name !== "reels" && name !== "plus"} />; };
  return (
    <Tabs screenOptions={{
      headerShown: false,
      tabBarActiveTintColor: C.text,
      tabBarInactiveTintColor: C.faint,
      // ارتفاع كافٍ للحروف العربية (لا قص للتسميات) + المنطقة الآمنة السفلية
      tabBarStyle: { backgroundColor: C.surface, borderTopColor: C.border, direction: rtl ? "rtl" : "ltr", height: 68 + ins.bottom, paddingTop: 4, paddingBottom: Math.max(ins.bottom, 4) },
      sceneStyle: { backgroundColor: C.bg },
      tabBarLabelStyle: { fontSize: 11, lineHeight: 16, fontWeight: "600" },
    }}>
      <Tabs.Screen name="index" options={{ title: t("nav.home"), tabBarIcon: icon("home") }} />
      <Tabs.Screen name="reels" options={{ title: t("nav.reels"), tabBarIcon: icon("reels") }} />
      <Tabs.Screen name="create" options={{ title: t("nav.create"), tabBarIcon: icon("plus") }} />
      <Tabs.Screen name="messages" options={{ title: t("nav.messages"), tabBarIcon: icon("chat"), tabBarBadge: unreadMsgs || undefined, tabBarBadgeStyle: { backgroundColor: C.danger } }} />
      <Tabs.Screen name="profile" options={{ title: t("mobile.tabProfile"), tabBarIcon: icon("user") }} />
    </Tabs>
  );
}
