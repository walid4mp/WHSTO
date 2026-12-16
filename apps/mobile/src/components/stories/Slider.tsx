import { useRef, useState } from "react";
import { View, type GestureResponderEvent } from "react-native";
import { useI18n } from "../../lib/i18n";
import { C, S } from "../../lib/theme";
import { Row, Txt } from "../ui";

/**
 * شريط تمرير بسيط بلا مكتبات إضافية (المدة، الصوت، القص، الحجم).
 * يتبع اتجاه اللغة: في العربية يبدأ من اليمين. يدعم أزرار الوصول (زيادة/نقصان).
 */
export function Slider({ label, value, min, max, step = 1, onChange, testID, format }: {
  label: string; value: number; min: number; max: number; step?: number; onChange: (v: number) => void; testID?: string; format?: (v: number) => string;
}) {
  const { rtl } = useI18n();
  const [w, setW] = useState(0);
  const originX = useRef(0);
  const range = Math.max(1e-9, max - min);
  const frac = Math.min(1, Math.max(0, (value - min) / range));
  const snap = (v: number) => Math.min(max, Math.max(min, Math.round((v - min) / step) * step + min));
  const fromX = (x: number) => {
    if (!w) return;
    let f = Math.min(1, Math.max(0, x / w));
    if (rtl) f = 1 - f;
    const v = Number(snap(min + f * range).toFixed(4));
    if (v !== value) onChange(v);
  };
  // أبناء الشريط لا يستقبلون اللمس، فـlocationX عند البداية نسبةً إلى الشريط نفسه؛ ثم نتابع بـpageX
  const start = (e: GestureResponderEvent) => {
    originX.current = e.nativeEvent.pageX - e.nativeEvent.locationX;
    fromX(e.nativeEvent.locationX);
  };
  const move = (e: GestureResponderEvent) => fromX(e.nativeEvent.pageX - originX.current);
  return (
    <View style={{ gap: 2 }}>
      <Row style={{ justifyContent: "space-between" }}>
        <Txt variant="small">{label}</Txt>
        <Txt variant="faint">{format ? format(value) : String(value)}</Txt>
      </Row>
      <View
        testID={testID} accessible accessibilityRole="adjustable" accessibilityLabel={label}
        accessibilityValue={{ min, max, now: value, text: format ? format(value) : String(value) }}
        accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
        onAccessibilityAction={(e) => onChange(snap(value + (e.nativeEvent.actionName === "increment" ? step : -step)))}
        onLayout={(e) => setW(e.nativeEvent.layout.width)}
        onStartShouldSetResponder={() => true} onMoveShouldSetResponder={() => true} onResponderTerminationRequest={() => false}
        onResponderGrant={start} onResponderMove={move}
        style={{ height: 36, justifyContent: "center", direction: "ltr" }}
      >
        <View pointerEvents="none" style={{ height: 4, borderRadius: 2, backgroundColor: C.surface3 }}>
          <View style={{ position: "absolute", top: 0, bottom: 0, [rtl ? "right" : "left"]: 0, width: `${frac * 100}%`, borderRadius: 2, backgroundColor: C.purple }} />
        </View>
        <View pointerEvents="none" style={{ position: "absolute", [rtl ? "right" : "left"]: Math.max(0, frac * w - 11), width: 22, height: 22, borderRadius: 11, backgroundColor: C.gold, borderWidth: 3, borderColor: C.surface, marginTop: 0 }} />
      </View>
      <View style={{ height: S(0.25) }} />
    </View>
  );
}
