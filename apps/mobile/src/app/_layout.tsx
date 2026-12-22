import { useEffect, useState } from "react";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import * as SplashScreen from "expo-splash-screen";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { AuthProvider, useAuth } from "../lib/auth";
import { I18nProvider, useI18n } from "../lib/i18n";
import { ToastProvider } from "../components/ui";
import { Connecting } from "../components/Connecting";
import { ConnectionBanner } from "../components/ConnectionBanner";
import { CallProvider } from "../components/Calls";
import { usePushRegistration } from "../lib/push";
import { C } from "../lib/theme";
import { AppearanceProvider, useAppearance } from "../lib/appearance";
import { MotionProvider, useMotion } from "../lib/motion";
import { FxProvider } from "../components/motion";
import { useFonts, IBMPlexSansArabic_400Regular, IBMPlexSansArabic_500Medium, IBMPlexSansArabic_600SemiBold, IBMPlexSansArabic_700Bold } from "@expo-google-fonts/ibm-plex-sans-arabic";

SplashScreen.preventAutoHideAsync().catch(() => {});

function ThemedStatusBar() {
  const { mode } = useAppearance();
  return <StatusBar style={mode === "light" ? "dark" : "light"} />;
}

function RootNav() {
  const { user, ready, verified, connecting, connectError, retry } = useAuth();
  const { rtl } = useI18n();
  const { reduced } = useMotion();
  // انتقال سينمائي بين الصفحات: الصفحة الجديدة تدخل من جهة القراءة وتنزاح السابقة قليلاً (أسلوب iOS)،
  // وعند تقليل الحركة يصبح الانتقال تلاشياً بسيطاً
  const pageAnim = reduced ? "fade" : rtl ? "ios_from_left" : "ios_from_right";
  const [slow, setSlow] = useState(false);
  useEffect(() => { const t = setTimeout(() => setSlow(true), 1500); return () => clearTimeout(t); }, []);
  const showConnecting = !ready && (slow || connectError);
  useEffect(() => { if (ready || showConnecting) SplashScreen.hideAsync().catch(() => {}); }, [ready, showConnecting]);
  usePushRegistration(verified);
  if (!ready) return showConnecting ? <Connecting failed={connectError} busy={connecting} onRetry={retry} /> : null;
  return (
    <>
    <CallProvider key={user?.id ?? "-"} enabled={!!user && verified}>
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: C.bg }, animation: pageAnim }}>
      <Stack.Protected guard={!user}>
        <Stack.Screen name="(auth)" />
      </Stack.Protected>
      <Stack.Protected guard={!!user && !verified}>
        <Stack.Screen name="verify" />
      </Stack.Protected>
      <Stack.Protected guard={!!user && verified}>
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="post/[id]" />
        <Stack.Screen name="u/[username]" />
        <Stack.Screen name="chat/[id]" />
        <Stack.Screen name="new-chat" options={{ presentation: "modal" }} />
        <Stack.Screen name="notifications" />
        <Stack.Screen name="wallet" />
        <Stack.Screen name="settings" />
        <Stack.Screen name="edit-profile" options={{ presentation: "modal" }} />
        <Stack.Screen name="search" />
        <Stack.Screen name="story/[userId]" options={{ animation: "fade", contentStyle: { backgroundColor: "#000" } }} />
        <Stack.Screen name="story-new" options={{ presentation: "fullScreenModal", contentStyle: { backgroundColor: "#000" } }} />
        <Stack.Screen name="reel-new" options={{ headerShown: false, presentation: "fullScreenModal", contentStyle: { backgroundColor: "#000" } }} />
        <Stack.Screen name="stories/[tab]" />
        <Stack.Screen name="games/index" />
        <Stack.Screen name="games/challenge" options={{ presentation: "modal" }} />
        <Stack.Screen name="games/reflex" />
        <Stack.Screen name="games/[id]" />
        <Stack.Screen name="games/rooms/[id]" />
        <Stack.Screen name="rooms/index" />
        <Stack.Screen name="rooms/[id]" />
        <Stack.Screen name="call/[id]" options={{ animation: reduced ? "fade" : "slide_from_bottom", contentStyle: { backgroundColor: "#000" } }} />
        <Stack.Screen name="live/index" />
        <Stack.Screen name="live/[id]" options={{ animation: "fade", contentStyle: { backgroundColor: "#000" } }} />
        <Stack.Screen name="hub" />
        <Stack.Screen name="tag/[tag]" />
        <Stack.Screen name="ai" />
        <Stack.Screen name="love" />
        <Stack.Screen name="creator" />
        <Stack.Screen name="ads" />
        <Stack.Screen name="communities/index" />
        <Stack.Screen name="c/[id]/index" />
        <Stack.Screen name="c/[id]/[channelId]" />
        <Stack.Screen name="invite/[code]" />
        <Stack.Screen name="saved" />
      </Stack.Protected>
    </Stack>
    </CallProvider>
    <ConnectionBanner />
    </>
  );
}

export default function RootLayout() {
  // الخط الموحّد مع الويب؛ عند فشل التحميل نتابع بخط النظام بدل تعليق الشاشة
  const [fontsLoaded, fontError] = useFonts({ IBMPlexSansArabic_400Regular, IBMPlexSansArabic_500Medium, IBMPlexSansArabic_600SemiBold, IBMPlexSansArabic_700Bold });
  if (!fontsLoaded && !fontError) return null;
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <MotionProvider>
          <AppearanceProvider>
            <I18nProvider>
              <AuthProvider>
                <ToastProvider>
                  <FxProvider>
                    <ThemedStatusBar />
                    <RootNav />
                  </FxProvider>
                </ToastProvider>
              </AuthProvider>
            </I18nProvider>
          </AppearanceProvider>
        </MotionProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
