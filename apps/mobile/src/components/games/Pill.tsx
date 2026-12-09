import { Text, View } from "react-native";
import { C, F, FONT, R, hexA } from "../../lib/theme";
import { Icon } from "../Icon";

export type PillTone = "default" | "purple" | "blue" | "gold" | "success" | "danger";

/** شارة صغيرة (حالة، دور، فريق، نتيجة) بنفس ألوان شارات الويب */
export function Pill({ text, tone = "default", icon }: { text: string; tone?: PillTone; icon?: string }) {
  const color = tone === "purple" ? C.violet : tone === "blue" ? C.blue : tone === "gold" ? C.gold : tone === "success" ? C.success : tone === "danger" ? C.danger : C.muted;
  const bg = tone === "default" ? C.surface2 : hexA(color, 0.14);
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 3, paddingHorizontal: 8, paddingVertical: 2, borderRadius: R.pill, backgroundColor: bg, borderWidth: 1, borderColor: tone === "default" ? C.border : hexA(color, 0.35) }}>
      {icon && <Icon name={icon} size={12} color={color} />}
      <Text style={{ color, fontFamily: FONT.semibold, fontSize: F.xs, lineHeight: 18 }} numberOfLines={1}>{text}</Text>
    </View>
  );
}
