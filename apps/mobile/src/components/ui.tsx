import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from "react";
import { ActivityIndicator, Animated, Pressable, StyleSheet, Text, TextInput, View, type PressableProps, type StyleProp, type TextInputProps, type TextProps, type TextStyle, type ViewStyle } from "react-native";
import { Image } from "expo-image";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { C, F, R, S } from "../lib/theme";
import { useI18n } from "../lib/i18n";
import { errorText } from "../lib/errors";
import { abs } from "../lib/api";
import { Icon } from "./Icon";

/** نص يحترم اتجاه اللغة الحالية */
export function Txt({ style, variant = "body", ...p }: TextProps & { variant?: "body" | "muted" | "faint" | "title" | "h1" | "small" | "bold" }) {
  const { rtl } = useI18n();
  return <Text {...p} style={[styles.base, { textAlign: rtl ? "right" : "left", writingDirection: rtl ? "rtl" : "ltr" }, styles[variant], style]} />;
}

type BtnKind = "primary" | "ghost" | "danger" | "blue" | "plain";
export function Button({ title, kind = "primary", loading, icon, style, small, disabled, ...p }: Omit<PressableProps, "style"> & { title: string; kind?: BtnKind; loading?: boolean; icon?: string; style?: StyleProp<ViewStyle>; small?: boolean }) {
  const bg = { primary: C.purple, blue: C.blue, ghost: C.surface2, danger: C.danger, plain: "transparent" }[kind];
  const off = disabled || loading;
  return (
    <Pressable accessibilityRole="button" accessibilityState={{ disabled: !!off, busy: !!loading }} disabled={off} {...p}
      style={({ pressed }) => [styles.btn, small && styles.btnSm, { backgroundColor: bg, opacity: off ? 0.5 : pressed ? 0.85 : 1 }, style]}>
      {loading ? <ActivityIndicator color={C.text} /> : <>
        {icon && <Icon name={icon} size={small ? 16 : 18} />}
        <Text style={[styles.btnText, small && { fontSize: F.sm }]}>{title}</Text>
      </>}
    </Pressable>
  );
}

export function IconButton({ name, onPress, label, color, size = 22, fill, badge }: { name: string; onPress?: () => void; label: string; color?: string; size?: number; fill?: boolean; badge?: number }) {
  const { rtl } = useI18n();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} hitSlop={8} style={({ pressed }) => [styles.iconBtn, pressed && { backgroundColor: C.surface2 }]}>
      <Icon name={name} size={size} color={color} fill={fill} flip={rtl && (name === "arrow" || name === "send")} />
      {!!badge && <View style={styles.badge}><Text style={styles.badgeText}>{badge > 99 ? "99+" : badge}</Text></View>}
    </Pressable>
  );
}

export function Field({ label, error, hint, style, ...p }: TextInputProps & { label?: string; error?: string | null; hint?: string }) {
  const { rtl } = useI18n();
  return (
    <View style={{ gap: S(1) }}>
      {label && <Txt variant="small" style={{ color: C.muted }}>{label}</Txt>}
      <TextInput placeholderTextColor={C.faint} selectionColor={C.purple} {...p} accessibilityLabel={p.accessibilityLabel ?? label}
        style={[styles.input, { textAlign: rtl ? "right" : "left" }, !!error && { borderColor: C.danger }, style as StyleProp<TextStyle>]} />
      {!!error && <Txt variant="small" style={{ color: C.danger }} accessibilityLiveRegion="polite">{error}</Txt>}
      {!error && hint && <Txt variant="faint">{hint}</Txt>}
    </View>
  );
}

export function Avatar({ uri, name, size = 40 }: { uri?: string | null; name?: string | null; size?: number }) {
  const initials = (name ?? "?").trim().slice(0, 1).toUpperCase();
  return uri
    ? <Image source={{ uri: abs(uri) }} style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: C.surface2 }} contentFit="cover" accessibilityIgnoresInvertColors />
    : <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: C.purple, alignItems: "center", justifyContent: "center" }}><Text style={{ color: C.text, fontWeight: "700", fontSize: size * 0.4 }}>{initials}</Text></View>;
}

export function Verified({ type }: { type?: string | null }) {
  if (!type) return null;
  return <View accessibilityLabel="verified" style={{ width: 16, height: 16, borderRadius: 8, backgroundColor: C.blue, alignItems: "center", justifyContent: "center" }}><Icon name="check" size={11} /></View>;
}

export function Card({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[styles.card, style]}>{children}</View>;
}

export function Row({ children, style, gap = 1 }: { children: ReactNode; style?: StyleProp<ViewStyle>; gap?: number }) {
  return <View style={[{ flexDirection: "row", alignItems: "center", gap: S(gap) }, style]}>{children}</View>;
}

/** حالات موحدة: تحميل / فارغ / خطأ */
export function Loading({ label }: { label?: string }) {
  const { t } = useI18n();
  return <View style={styles.state} accessibilityLiveRegion="polite"><ActivityIndicator color={C.purple} size="large" /><Txt variant="muted" style={{ textAlign: "center" }}>{label ?? t("common.loading")}</Txt></View>;
}
export function Empty({ icon = "inbox", title, sub, action }: { icon?: string; title: string; sub?: string; action?: ReactNode }) {
  return <View style={styles.state}><View style={styles.stateIcon}><Icon name={icon} size={28} color={C.muted} /></View><Txt variant="title" style={{ textAlign: "center" }}>{title}</Txt>{sub && <Txt variant="muted" style={{ textAlign: "center" }}>{sub}</Txt>}{action}</View>;
}
export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const { t } = useI18n();
  return <View style={styles.state} accessibilityRole="alert"><View style={[styles.stateIcon, { backgroundColor: "#3A1F24" }]}><Icon name="x" size={28} color={C.danger} /></View><Txt variant="title" style={{ textAlign: "center" }}>{errorText(error, t)}</Txt>{onRetry && <Button title={t("common.retry")} kind="ghost" onPress={onRetry} />}</View>;
}

export function Notice({ text, kind = "error" }: { text: string; kind?: "error" | "success" | "info" }) {
  const color = kind === "error" ? C.danger : kind === "success" ? C.success : C.blue;
  return <View accessibilityRole="alert" style={{ borderRadius: R.md, padding: S(1.5), backgroundColor: color + "22", borderWidth: 1, borderColor: color + "55" }}><Txt style={{ color: C.text }}>{text}</Txt></View>;
}

export function Screen({ children, style, edges = ["top"] }: { children: ReactNode; style?: StyleProp<ViewStyle>; edges?: ("top" | "bottom")[] }) {
  const { rtl } = useI18n();
  const ins = useSafeAreaInsets();
  return <View style={[{ flex: 1, backgroundColor: C.bg, direction: rtl ? "rtl" : "ltr", paddingTop: edges.includes("top") ? ins.top : 0, paddingBottom: edges.includes("bottom") ? ins.bottom : 0 }, style]}>{children}</View>;
}

export function Header({ title, onBack, right }: { title: string; onBack?: () => void; right?: ReactNode }) {
  const { t } = useI18n();
  return (
    <Row style={styles.header}>
      {onBack && <IconButton name="arrow" label={t("common.back")} onPress={onBack} />}
      <Txt variant="title" style={{ flex: 1 }} numberOfLines={1} accessibilityRole="header">{title}</Txt>
      {right}
    </Row>
  );
}

export function Tabs<T extends string>({ value, onChange, items }: { value: T; onChange: (v: T) => void; items: { key: T; label: string }[] }) {
  return (
    <Row style={{ paddingHorizontal: S(2), paddingBottom: S(1) }} gap={1}>
      {items.map((i) => (
        <Pressable key={i.key} onPress={() => onChange(i.key)} accessibilityRole="tab" accessibilityState={{ selected: value === i.key }}
          style={[styles.tab, value === i.key && { backgroundColor: C.text }]}>
          <Text style={{ color: value === i.key ? C.bg : C.muted, fontWeight: "600", fontSize: F.sm }}>{i.label}</Text>
        </Pressable>
      ))}
    </Row>
  );
}

/** رسائل تأكيد عابرة (Toast) */
const ToastCtx = createContext<(msg: string) => void>(() => {});
export function ToastProvider({ children }: { children: ReactNode }) {
  const [msg, setMsg] = useState<string | null>(null);
  const [op] = useState(() => new Animated.Value(0));
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const ins = useSafeAreaInsets();
  const show = useCallback((m: string) => {
    setMsg(m);
    Animated.timing(op, { toValue: 1, duration: 150, useNativeDriver: true }).start();
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => Animated.timing(op, { toValue: 0, duration: 200, useNativeDriver: true }).start(() => setMsg(null)), 2800);
  }, [op]);
  return (
    <ToastCtx.Provider value={show}>
      {children}
      {msg && <Animated.View pointerEvents="none" accessibilityLiveRegion="polite" style={[styles.toast, { opacity: op, bottom: ins.bottom + 88 }]}><Text style={{ color: C.text, textAlign: "center" }}>{msg}</Text></Animated.View>}
    </ToastCtx.Provider>
  );
}
export const useToast = () => useContext(ToastCtx);

const styles = StyleSheet.create({
  base: { color: C.text, fontSize: F.md, lineHeight: 22 },
  body: {},
  muted: { color: C.muted, fontSize: F.sm, lineHeight: 20 },
  faint: { color: C.faint, fontSize: F.xs, lineHeight: 16 },
  small: { fontSize: F.sm, lineHeight: 20 },
  bold: { fontWeight: "700" },
  title: { fontSize: F.lg, fontWeight: "700", lineHeight: 24 },
  h1: { fontSize: F.xxl, fontWeight: "800", lineHeight: 40 },
  btn: { minHeight: 48, borderRadius: R.md, paddingHorizontal: S(2.5), flexDirection: "row", alignItems: "center", justifyContent: "center", gap: S(1) },
  btnSm: { minHeight: 36, paddingHorizontal: S(2), borderRadius: R.sm },
  btnText: { color: C.text, fontWeight: "700", fontSize: F.md },
  iconBtn: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" },
  badge: { position: "absolute", top: 4, end: 2, minWidth: 18, height: 18, borderRadius: 9, backgroundColor: C.danger, alignItems: "center", justifyContent: "center", paddingHorizontal: 4 },
  badgeText: { color: C.text, fontSize: 10, fontWeight: "700" },
  input: { minHeight: 48, borderRadius: R.md, borderWidth: 1, borderColor: C.border, backgroundColor: C.surface, color: C.text, paddingHorizontal: S(2), fontSize: F.md },
  card: { backgroundColor: C.surface, borderRadius: R.lg, padding: S(2), borderWidth: 1, borderColor: C.border },
  state: { alignItems: "center", justifyContent: "center", padding: S(4), gap: S(2), flexGrow: 1 },
  stateIcon: { width: 64, height: 64, borderRadius: 32, backgroundColor: C.surface2, alignItems: "center", justifyContent: "center" },
  header: { paddingHorizontal: S(1), height: 56 },
  tab: { paddingHorizontal: S(2), height: 36, borderRadius: R.pill, backgroundColor: C.surface2, alignItems: "center", justifyContent: "center" },
  toast: { position: "absolute", start: S(3), end: S(3), backgroundColor: C.surface2, borderRadius: R.md, padding: S(2), borderWidth: 1, borderColor: C.border },
});
