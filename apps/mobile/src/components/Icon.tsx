import Svg, { Path } from "react-native-svg";
import { ICON_PATHS } from "@whsto/icons";
import { C } from "../lib/theme";

/** نفس الأيقونات الخطية الأصلية المستخدمة في الويب */
export function Icon({ name, size = 22, color = C.text, fill = false, flip = false }: { name: string; size?: number; color?: string; fill?: boolean; flip?: boolean }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill={fill ? color : "none"} stroke={color} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" style={flip ? { transform: [{ scaleX: -1 }] } : undefined}>
      <Path d={ICON_PATHS[name] ?? ICON_PATHS.info} />
    </Svg>
  );
}
