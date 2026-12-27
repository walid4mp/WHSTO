import { Pressable, ScrollView, View, useWindowDimensions } from "react-native";
import { router, type Href } from "expo-router";
import { useI18n } from "../lib/i18n";
import { G, R, S, glow } from "../lib/theme";
import { Gradient, Header, Screen, Txt } from "../components/ui";
import { Icon } from "../components/Icon";
import { ShopTile } from "../components/Shop";

type Tile = { href: Href; label: string; icon: string; colors: readonly [string, string, ...string[]] };

/** مركز الاستكشاف: كل أقسام WHSTO في مكان واحد (نفس أقسام القائمة الجانبية في الويب) */
export default function Hub() {
  const { t } = useI18n();
  const { width } = useWindowDimensions();
  const tiles: Tile[] = [
    { href: "/live", label: t("nav.live"), icon: "live", colors: G.live },
    { href: "/rooms", label: t("nav.rooms"), icon: "mic", colors: G.primary },
    { href: "/games", label: t("nav.games"), icon: "game", colors: G.brand },
    { href: "/wallet", label: t("nav.wallet"), icon: "wallet", colors: G.gold },
    { href: "/subscriptions", label: t("subs.title"), icon: "crown", colors: ["#A855F7", "#E9A317"] },
    { href: "/communities", label: t("communities.title"), icon: "users", colors: ["#4285E8", "#2BB39A"] },
    { href: "/search", label: t("nav.explore"), icon: "search", colors: ["#2BB39A", "#4285E8"] },
    { href: "/saved", label: t("saved.title"), icon: "bookmark", colors: ["#7652D6", "#E9A317"] },
    { href: "/love", label: t("love.title"), icon: "heart", colors: ["#FF4F9A", "#B44CFF"] },
    { href: "/ai", label: t("ai.title"), icon: "spark", colors: ["#7652D6", "#2BB39A"] },
    { href: "/creator", label: t("creator.title"), icon: "chart", colors: ["#E9A317", "#FF7A45"] },
    { href: "/ads", label: t("ads.title"), icon: "megaphone", colors: ["#4285E8", "#7652D6"] },
    { href: "/settings", label: t("nav.settings"), icon: "settings", colors: ["#5B5570", "#3A3550"] },
  ];
  const w = (width - S(2) * 2 - S(1.5)) / 2;
  return (
    <Screen>
      <Header title={t("nav.explore")} onBack={() => router.back()} />
      <ScrollView contentContainerStyle={{ padding: S(2), flexDirection: "row", flexWrap: "wrap", gap: S(1.5) }}>
        <ShopTile />
        {tiles.map((x) => (
          <Pressable key={x.label} onPress={() => router.push(x.href)} accessibilityRole="button" accessibilityLabel={x.label} style={({ pressed }) => ({ width: w, transform: [{ scale: pressed ? 0.97 : 1 }] })}>
            <Gradient colors={x.colors} style={[{ height: 112, borderRadius: R.lg, padding: S(1.5), justifyContent: "space-between" }, glow(x.colors[0], 12, 0.35)]}>
              <View style={{ width: 42, height: 42, borderRadius: 21, backgroundColor: "rgba(255,255,255,0.2)", alignItems: "center", justifyContent: "center" }}>
                <Icon name={x.icon} size={22} color="#fff" />
              </View>
              <Txt variant="bold" numberOfLines={1} style={{ color: "#fff" }}>{x.label}</Txt>
            </Gradient>
          </Pressable>
        ))}
      </ScrollView>
    </Screen>
  );
}
