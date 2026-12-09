import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useAuth } from "../lib/auth";
import { useI18n } from "../lib/i18n";
import { C, glow, R, S } from "../lib/theme";
import { Txt } from "./ui";

/**
 * شريط صغير أعلى الشاشة بدل حجب التطبيق: يظهر حين يتأخر الخادم (استيقاظ من السكون) أو تنقطع الشبكة،
 * والتطبيق يعيد المحاولة تلقائياً ويبقى المستخدم في حسابه.
 */
export function ConnectionBanner() {
  const { user, ready, connecting, connectError, retry } = useAuth();
  const { t } = useI18n();
  const insets = useSafeAreaInsets();
  const [slow, setSlow] = useState(false);
  // لا يظهر الشريط في المحاولات السريعة، بل حين يتأخر الاتصال أكثر من ثانيتين ونصف
  useEffect(() => {
    const tm = setTimeout(() => setSlow(connecting), connecting ? 2500 : 0);
    return () => clearTimeout(tm);
  }, [connecting]);
  if (!ready || !user || !(connectError || slow)) return null;
  return (
    <View pointerEvents="box-none" style={{ position: "absolute", top: insets.top + S(1), left: S(2), right: S(2), alignItems: "center", zIndex: 100 }}>
      <View accessibilityRole="alert" accessibilityLiveRegion="polite" style={[{ flexDirection: "row", alignItems: "center", gap: S(1), backgroundColor: C.surface2, borderColor: C.borderStrong, borderWidth: 1, borderRadius: R.pill, paddingVertical: S(1), paddingHorizontal: S(2), maxWidth: 520 }, glow(C.glow, 12, 0.25)]}>
        {connecting ? <ActivityIndicator size="small" color={C.purple} /> : <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: C.gold }} />}
        <Txt variant="small" style={{ flexShrink: 1 }}>{connectError ? t("mobile.offlineRetrying") : t("mobile.reconnecting")}</Txt>
        {connectError && !connecting ? (
          <Pressable onPress={retry} hitSlop={10} accessibilityRole="button">
            <Txt variant="small" style={{ color: C.violet, fontWeight: "700" }}>{t("common.retry")}</Txt>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}
