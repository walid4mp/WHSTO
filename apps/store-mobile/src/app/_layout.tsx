import { IBMPlexSansArabic_400Regular, IBMPlexSansArabic_500Medium, IBMPlexSansArabic_700Bold, useFonts } from "@expo-google-fonts/ibm-plex-sans-arabic";
import { Lalezar_400Regular } from "@expo-google-fonts/lalezar";
import { Stack } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { useEffect } from "react";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { ToastProvider } from "../components/ui";
import { AuthProvider, useAuth } from "../lib/auth";
import { CartProvider } from "../lib/cart";
import { FavoritesProvider } from "../lib/favorites";
import { I18nProvider, useT } from "../lib/i18n";
import { PlaceProvider } from "../lib/place";
import { usePush } from "../lib/push";
import { useC } from "../lib/theme";

SplashScreen.preventAutoHideAsync().catch(() => {});
function Nav() {
  const { ready, me } = useAuth(), { rtl, lang } = useT(), c = useC();
  usePush(ready ? me?.id : undefined, lang);
  useEffect(() => { if (ready) SplashScreen.hideAsync().catch(() => {}); }, [ready]);
  return ready ? <><StatusBar style="auto" /><Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: c.paper }, animation: rtl ? "ios_from_left" : "ios_from_right" }} /></> : null;
}
export default function Root() {
  // إن فشل تحميل الخط نتابع بخط النظام
  const [ok, failed] = useFonts({ IBMPlexSansArabic_400Regular, IBMPlexSansArabic_500Medium, IBMPlexSansArabic_700Bold, Lalezar_400Regular });
  if (!ok && !failed) return null;
  return <GestureHandlerRootView style={{ flex: 1 }}><SafeAreaProvider><I18nProvider><AuthProvider><CartProvider><PlaceProvider><ToastProvider><FavoritesProvider><Nav /></FavoritesProvider></ToastProvider></PlaceProvider></CartProvider></AuthProvider></I18nProvider></SafeAreaProvider></GestureHandlerRootView>;
}
