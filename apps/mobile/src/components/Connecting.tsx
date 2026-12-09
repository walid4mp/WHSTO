import { ActivityIndicator, Image, View } from "react-native";
import { useI18n } from "../lib/i18n";
import { C, S } from "../lib/theme";
import { Button, Txt } from "./ui";

/**
 * شاشة الاتصال الأولى (حين لا توجد بيانات محفوظة للحساب على الجهاز): تظهر حين يتأخر الخادم أو تنقطع الشبكة،
 * بدل إخراج المستخدم من حسابه. إعادة المحاولة تستمر تلقائياً في الحالتين.
 */
export function Connecting({ failed, busy, onRetry }: { failed: boolean; busy?: boolean; onRetry: () => void }) {
  const { t } = useI18n();
  return (
    <View style={{ flex: 1, backgroundColor: C.bg, alignItems: "center", justifyContent: "center", padding: S(4), gap: S(2) }}>
      <Image source={require("../../assets/logo.png")} style={{ width: 112, height: 112, borderRadius: 28 }} accessibilityIgnoresInvertColors />
      {failed ? (
        <>
          <Txt variant="title" style={{ textAlign: "center" }}>{t("mobile.connectFailed")}</Txt>
          <Txt variant="muted" style={{ textAlign: "center" }} accessibilityLiveRegion="polite">{t("mobile.connectFailedHint")}</Txt>
          <Button title={t("common.retry")} onPress={onRetry} loading={busy} />
        </>
      ) : (
        <>
          <ActivityIndicator color={C.purple} size="large" />
          <Txt variant="muted" style={{ textAlign: "center" }} accessibilityLiveRegion="polite">{t("mobile.connecting")}</Txt>
        </>
      )}
    </View>
  );
}
