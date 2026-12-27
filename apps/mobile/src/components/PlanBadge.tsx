import { View } from "react-native";
import Svg, { Circle, Path } from "react-native-svg";
import { useI18n } from "../lib/i18n";
import { badgeOf, usePlans } from "../lib/plans";
import { BADGE_GLYPHS, txt } from "../lib/verification";

/** شارة الاشتراك (دائرة بلون الباقة ورمزها)، منفصلة عن ختم التوثيق؛ تظهر فقط إن كانت الباقة تمنح الشارة */
export function PlanBadge({ plan, size = 16 }: { plan?: string | null; size?: number }) {
  const { t, locale } = useI18n();
  usePlans();
  if (!plan || plan === "free") return null;
  const b = badgeOf(plan);
  if (b && !b.badge) return null;
  const color = b?.color ?? "#A855F7";
  const g = BADGE_GLYPHS[b?.icon ?? "star"] ?? BADGE_GLYPHS.star;
  return (
    <View accessible accessibilityRole="image" accessibilityLabel={t("subs.badgeTitle", { name: b ? txt(b.name, locale) : plan })} testID="plan-badge" {...({ dataSet: { plan } } as object)} style={{ width: size, height: size }}>
      <Svg width={size} height={size} viewBox="0 0 24 24">
        <Circle cx={12} cy={12} r={10.5} fill={color} />
        <Circle cx={12} cy={12} r={10.5} fill="none" stroke="#fff" strokeOpacity={0.55} strokeWidth={1.2} />
        <Path d={g.d} fill={g.fill ? "#fff" : "none"} stroke="#fff" strokeWidth={g.fill ? 0.6 : 2} strokeLinecap="round" strokeLinejoin="round" />
      </Svg>
    </View>
  );
}
