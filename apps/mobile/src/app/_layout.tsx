import { useEffect, useState } from "react";
import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import * as SplashScreen from "expo-splash-screen";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { AuthProvider, useAuth } from "../lib/auth";
import { I18nProvider } from "../lib/i18n";
import { ToastProvider } from "../components/ui";
import { Connecting } from "../components/Connecting";
import { ConnectionBanner } from "../components/ConnectionBanner";
import { CallProvider } from "../components/Calls";
import { usePushRegistration } from "../lib/push";
import { C } from "../lib/theme";
import { AppearanceProvider, useAppearance } from "../lib/appearance";
import { useFonts, IBMPlexSansArabic_400Regular, IBMPlexSansArabic_500Medium, IBMPlexSansArabic_600SemiBold, IBMPlexSansArabic_700Bold } from "@expo-google-fonts/ibm-plex-sans-arabic";

SplashScreen.preventAutoHideAsync().catch(() => {});

function ThemedStatusBar() {
  const { mode } = useAppearance();
  return <StatusBar style={mode === "light" ? "dark" : "light"} />;
}

function RootNav() {
  const { user, ready, verified, connecting, connectError, retry } = useAuth();
  const [slow, setSlow] = useState(false);
  useEffect(() => { const t = setTimeout(() => setSlow(true), 1500); return () => clearTimeout(t); }, []);
  const showConnecting = !ready && (slow || connectError);
  useEffect(() => { if (ready || showConnecting) SplashScreen.hideAsync().catch(() => {}); }, [ready, showConnecting]);
  usePushRegistration(verified);
  if (!ready) return showConnecting ? <Connecting failed={connectError} busy={connecting} onRetry={retry} /> : null;
  return (
    <>
    <CallProvider key={user?.id ?? "-"} enabled={!!user && verified}>
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: C.bg }, animation: "slide_from_right" }}>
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
        <Stack.Screen name="story-new" options={{ presentation: "modal" }} />
        <Stack.Screen name="games/index" />
        <Stack.Screen name="games/challenge" options={{ presentation: "modal" }} />
        <Stack.Screen name="games/reflex" />
        <Stack.Screen name="games/[id]" />
        <Stack.Screen name="games/rooms/[id]" />
        <Stack.Screen name="rooms/index" />
        <Stack.Screen name="rooms/[id]" />
        <Stack.Screen name="call/[id]" options={{ animation: "slide_from_bottom", contentStyle: { backgroundColor: "#000" } }} />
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
    <SafeAreaProvider>
      <AppearanceProvider>
        <I18nProvider>
          <AuthProvider>
            <ToastProvider>
              <ThemedStatusBar />
              <RootNav />
            </ToastProvider>
          </AuthProvider>
        </I18nProvider>
      </AppearanceProvider>
    </SafeAreaProvider>
  );
}
