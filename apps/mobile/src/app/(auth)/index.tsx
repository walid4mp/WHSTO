import { Image } from "expo-image";
import { router } from "expo-router";
import { Pressable, View } from "react-native";
import { Button, Screen, Txt } from "../../components/ui";
import { LOCALES, useI18n } from "../../lib/i18n";
import { C, R, S } from "../../lib/theme";

/** شاشة الترحيب: الأيقونة الرسمية كما هي، مع اختيار اللغة */
export default function Welcome() {
  const { t, locale, setLocale } = useI18n();
  return (
    <Screen edges={["top", "bottom"]} style={{ padding: S(3), justifyContent: "space-between" }}>
      <View style={{ flexDirection: "row", justifyContent: "center", gap: S(1) }}>
        {LOCALES.map((l) => (
          <Pressable key={l.code} onPress={() => setLocale(l.code)} accessibilityRole="button" accessibilityState={{ selected: locale === l.code }}
            style={{ paddingHorizontal: S(1.5), height: 36, justifyContent: "center", borderRadius: R.pill, backgroundColor: locale === l.code ? C.surface2 : "transparent" }}>
            <Txt variant="small" style={{ color: locale === l.code ? C.text : C.muted }}>{l.label}</Txt>
          </Pressable>
        ))}
      </View>
      <View style={{ alignItems: "center", gap: S(3) }}>
        <Image source={require("../../../assets/logo.png")} style={{ width: 160, height: 160, borderRadius: 36 }} accessibilityLabel="WHSTO" />
        <Txt variant="h1" style={{ textAlign: "center" }}>WHSTO</Txt>
        <Txt variant="muted" style={{ textAlign: "center", fontSize: 16 }}>{t("brand.tagline")}</Txt>
      </View>
      <View style={{ gap: S(1.5) }}>
        <Button title={t("auth.register")} onPress={() => router.push("/register")} />
        <Button title={t("auth.login")} kind="ghost" onPress={() => router.push("/login")} />
      </View>
    </Screen>
  );
}
