import { Image } from "expo-image";
import { router, useIsFocused } from "expo-router";
import { Pressable, View } from "react-native";
import { Button, Screen, Txt } from "../../components/ui";
import { Appear, Aurora, Halo } from "../../components/motion";
import { LOCALES, useI18n } from "../../lib/i18n";
import { C, R, S } from "../../lib/theme";

/** شاشة الترحيب: الأيقونة الرسمية كما هي، مع اختيار اللغة */
export default function Welcome() {
  const { t, locale, setLocale } = useI18n();
  const focused = useIsFocused();
  return (
    <Screen edges={["top", "bottom"]} style={{ padding: S(3), justifyContent: "space-between" }}>
      {/* خلفية ضوئية متحركة ببطء (تتوقف حين تُغطى الشاشة أو عند تقليل الحركة) */}
      <Aurora running={focused} />
      <View style={{ flexDirection: "row", justifyContent: "center", gap: S(1) }}>
        {LOCALES.map((l) => (
          <Pressable key={l.code} onPress={() => setLocale(l.code)} accessibilityRole="button" accessibilityState={{ selected: locale === l.code }}
            style={{ paddingHorizontal: S(1.5), height: 36, justifyContent: "center", borderRadius: R.pill, backgroundColor: locale === l.code ? C.surface2 : "transparent" }}>
            <Txt variant="small" style={{ color: locale === l.code ? C.text : C.muted }}>{l.label}</Txt>
          </Pressable>
        ))}
      </View>
      <View style={{ alignItems: "center", gap: S(3) }}>
        <Appear kind="zoom">
          <View>
            <Halo color={C.purple} spread={10} radius={44} running={focused} />
            <Image source={require("../../../assets/logo.png")} style={{ width: 160, height: 160, borderRadius: 36 }} accessibilityLabel="WHSTO" />
          </View>
        </Appear>
        <Appear index={2}><Txt variant="h1" style={{ textAlign: "center" }}>WHSTO</Txt></Appear>
        <Appear index={3}><Txt variant="muted" style={{ textAlign: "center", fontSize: 16 }}>{t("brand.tagline")}</Txt></Appear>
      </View>
      <Appear index={5} style={{ gap: S(1.5) }}>
        <Button title={t("auth.register")} onPress={() => router.push("/register")} />
        <Button title={t("auth.login")} kind="ghost" onPress={() => router.push("/login")} />
      </Appear>
    </Screen>
  );
}
