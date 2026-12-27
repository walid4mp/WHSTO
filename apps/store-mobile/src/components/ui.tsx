import { Image } from "expo-image";
import { router } from "expo-router";
import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from "react";
import { ActivityIndicator, FlatList, KeyboardAvoidingView, Modal, Pressable, RefreshControl, ScrollView, Text, TextInput, View, type StyleProp, type TextInputProps, type TextProps, type ViewStyle } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Path } from "react-native-svg";
import { STAR } from "@whsto/store-shared";
import { useT, type Opt } from "../lib/i18n";
import type { Loaded } from "../lib/hooks";
import { FONT, NIGHT, PAD, useC } from "../lib/theme";

const PATHS = {
  heart: "M12 20s-7.500-4.600-7.500-10.200A4.300 4.300 0 0 1 12 7a4.300 4.300 0 0 1 7.500 2.800C19.500 15.400 12 20 12 20Z", copy: "M9 9h11v11H9zM15 9V4H4v11h5", tag: "M4 4h8l8 8-8 8-8-8zM8 8h.01", qr: "M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h2v2h-2zM18 14h2M20 18v2h-2M14 20h.01", search: "M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13Zm4.8-1.7L20 20", bell: "M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15L6 16Zm4 4.5h4", user: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-7.5 8a7.5 7.5 0 0 1 15 0",
  cart: "M3 4h2.5l2.3 11h10L20.5 7.5H6.3M9 19.5h.01M17 19.5h.01", box: "M4 8l8-4 8 4v8l-8 4-8-4V8Zm0 0 8 4 8-4M12 12v8",
  shop: "M4 9.5 5.5 4h13L20 9.5M4 9.5a2.7 2.7 0 0 0 5.3 0 2.7 2.7 0 0 0 5.4 0 2.7 2.7 0 0 0 5.3 0M5.5 12.5V20h13v-7.5M10 20v-4.5h4V20", street: "M3 11 12 4l9 7M6 9.5V20h12V9.5M10 20v-5h4v5",
  pin: "M12 21s7-6.2 7-11.5a7 7 0 1 0-14 0C5 14.8 12 21 12 21Zm0-9a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5", target: "M12 18a6 6 0 1 0 0-12 6 6 0 0 0 0 12ZM12 2.5v3.5M12 18v3.5M2.5 12H6M18 12h3.5", chat: "M4 5h16v11.5H10.5L6 20.5v-4H4z", share: "M12 15V3.5M8 7l4-3.5L16 7M5 12v8.5h14V12", image: "M4 5h16v14H4zM4 16l5-5 4 4 2.5-2.5L20 17M15.5 9.5h.01",
  x: "m6 6 12 12M18 6 6 18", plus: "M12 5v14M5 12h14", minus: "M5 12h14", back: "M15 5l-7 7 7 7", down: "M6 9.5l6 6 6-6", next: "M9 5l7 7-7 7", grid: "M4 4h6.500v6.500H4zM13.500 4H20v6.500h-6.500zM4 13.500h6.500V20H4zM13.500 13.500H20V20h-6.500z", filter: "M4 7h10M18 7h2M4 17h2M10 17h10M16 9.500a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5ZM8 19.500a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5",
  truck: "M3 6h11v10H3zM14 9.500h4l3 3.500v3h-7zM7 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM17 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4", cash: "M3 6.500h18v11H3zM12 14.500a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5M6 12h.01M18 12h.01", globe: "M12 20.500a8.500 8.500 0 1 0 0-17 8.500 8.500 0 0 0 0 17ZM3.500 12h17M12 3.500c5 5 5 12 0 17-5-5-5-12 0-17", clock: "M12 20.500a8.500 8.500 0 1 0 0-17 8.500 8.500 0 0 0 0 17ZM12 7.500V12l3 2", trash: "M5 7h14M9.500 7V4.500h5V7M7 7l1 13h8l1-13", star: "M12 3.500l2.600 5.400 5.900.8-4.300 4.100 1.050 5.900L12 16.900l-5.250 2.800 1.050-5.900L3.500 9.700l5.900-.8L12 3.500Z", check: "M5 12.5l4.5 4.5L19 7.5",
} as const;
export const HEART = "#d6204a";
export type IconName = keyof typeof PATHS;
export function Icon({ name, size = 22, color, flip, path, fill }: { fill?: string; name?: IconName; size?: number; color?: string; flip?: boolean; /** رسم من خارج القائمة، كأيقونة تصنيف */ path?: string }) {
  const c = useC();
  return <Svg width={size} height={size} viewBox="0 0 24 24" fill={fill ?? "none"} stroke={color ?? c.ink} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" style={flip ? { transform: [{ scaleX: -1 }] } : undefined}><Path d={path ?? PATHS[name!]} /></Svg>;
}

type TxtProps = TextProps & { size?: number; w?: 400 | 500 | 700; dim?: boolean; color?: string; center?: boolean };
export function Txt({ size = 16, w = 400, dim, color, center, style, ...p }: TxtProps) {
  const { rtl } = useT(), c = useC();
  return <Text {...p} style={[{ fontFamily: FONT[w], fontSize: size, lineHeight: Math.round(size * 1.55), color: color ?? (dim ? c.dim : c.ink), textAlign: center ? "center" : rtl ? "right" : "left", writingDirection: rtl ? "rtl" : "ltr" }, style]} />;
}
export const H = (p: TxtProps) => <Txt size={20} w={700} accessibilityRole="header" {...p} />;
/** نص يُفتح كرابط داخل الشاشة */
export function LinkTxt({ children, onPress, style }: { children: ReactNode; onPress(): void; style?: StyleProp<ViewStyle> }) {
  const c = useC();
  return <Pressable accessibilityRole="link" onPress={onPress} hitSlop={8} style={[{ minHeight: 44, justifyContent: "center", alignSelf: "flex-start" }, style]}><Txt w={500} color={c.main} style={{ textDecorationLine: "underline" }}>{children}</Txt></Pressable>;
}

/** زاوية سفلية تتبع اتجاه اللغة: صف بعرض الأب، لأن start وend لا يعملان بالطريقة نفسها على الهاتف وفي المتصفح */
export const Corner = ({ at, style, children }: { at: "start" | "end"; style?: ViewStyle; children: ReactNode }) => <View pointerEvents="box-none" style={[{ position: "absolute", bottom: 0, left: 0, right: 0, flexDirection: "row", justifyContent: at === "end" ? "flex-end" : "flex-start" }, style]}>{children}</View>;
export function Btn({ title, onPress, kind = "plain", busy, disabled, icon, style, color }: { /** لون النص على خلفية ثابتة */ color?: string; title: string; onPress(): void; kind?: "main" | "plain" | "risk"; busy?: boolean; disabled?: boolean; icon?: IconName; style?: StyleProp<ViewStyle> }) {
  const c = useC(), off = disabled || busy, fg = color ?? (kind === "main" ? c.onMain : kind === "risk" ? c.bad : c.ink);
  return <Pressable accessibilityRole="button" accessibilityState={{ disabled: !!off, busy: !!busy }} disabled={off} onPress={onPress} style={({ pressed }) => [{ minHeight: 48, borderRadius: 8, borderWidth: 1.5, borderColor: kind === "main" ? c.main : c.line, backgroundColor: kind === "main" ? c.main : pressed ? c.soft : "transparent", paddingHorizontal: 18, flexDirection: "row", gap: 6, alignItems: "center", justifyContent: "center", opacity: off ? 0.5 : pressed ? 0.85 : 1 }, style]}>
    {busy ? <ActivityIndicator color={fg} /> : icon && <Icon name={icon} size={20} color={fg} />}<Txt w={500} color={fg} center>{title}</Txt></Pressable>;
}
export function IconBtn({ name, label, onPress, badge, flip, color, on }: { /** قلب مملوء */ on?: boolean; color?: string; name: IconName; label: string; onPress(): void; badge?: number; flip?: boolean }) {
  const c = useC();
  return <Pressable accessibilityRole="button" accessibilityLabel={badge ? `${label} (${badge})` : label} onPress={onPress} style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center" }}><Icon name={name} flip={flip} color={on ? HEART : color} fill={on ? HEART : undefined} />
    {!!badge && <View style={{ position: "absolute", top: 3, end: 1, minWidth: 18, height: 18, borderRadius: 9, backgroundColor: c.gold, alignItems: "center", justifyContent: "center", paddingHorizontal: 4 }}><Text style={{ fontFamily: FONT[700], fontSize: 11, lineHeight: 16, color: "#1b1033" }}>{badge > 99 ? "99+" : badge}</Text></View>}</Pressable>;
}

const useBox = () => { const c = useC(); return { minHeight: 48, borderWidth: 1.5, borderColor: c.line, borderRadius: 8, backgroundColor: c.paper, paddingHorizontal: 12 } as const; };
function Label({ label, optional }: { label: string; optional?: boolean }) { const { t } = useT(); return <Txt size={15} w={500}>{label}{optional && <Txt size={13} dim>  ({t("c.optional")})</Txt>}</Txt>; }
export function Field({ label, hint, optional, ltr, multiline, style, ...p }: TextInputProps & { label: string; hint?: string; optional?: boolean; ltr?: boolean }) {
  const { rtl } = useT(), c = useC(), box = useBox(), [on, setOn] = useState(false), right = rtl && !ltr;
  return <View style={{ gap: 4 }}><Label label={label} optional={optional} />
    <TextInput accessibilityLabel={label} multiline={multiline} selectionColor={c.main} placeholderTextColor={c.dim} {...p} onFocus={(e) => { setOn(true); p.onFocus?.(e); }} onBlur={(e) => { setOn(false); p.onBlur?.(e); }}
      style={[box, { borderColor: on ? c.main : c.line, color: c.ink, fontFamily: FONT[400], fontSize: 16, paddingVertical: multiline ? 10 : 0, minHeight: multiline ? 110 : 48, textAlignVertical: multiline ? "top" : "center", textAlign: right ? "right" : "left", writingDirection: right ? "rtl" : "ltr" }, style]} />
    {hint && <Txt size={13} dim>{hint}</Txt>}</View>;
}
export function Check({ label, hint, checked, onChange, radio }: { label: ReactNode; hint?: string; checked: boolean; onChange(v: boolean): void; radio?: boolean }) {
  const c = useC();
  return <Pressable accessibilityRole={radio ? "radio" : "checkbox"} accessibilityState={{ checked }} onPress={() => onChange(!checked)} style={{ flexDirection: "row", gap: 10, minHeight: 44, alignItems: "center" }}>
    <View style={{ width: 22, height: 22, borderRadius: radio ? 11 : 5, borderWidth: 2, borderColor: checked ? c.main : c.dim, backgroundColor: checked && !radio ? c.main : "transparent", alignItems: "center", justifyContent: "center" }}>{checked && (radio ? <View style={{ width: 11, height: 11, borderRadius: 6, backgroundColor: c.main }} /> : <Icon name="check" size={16} color={c.onMain} />)}</View>
    <View style={{ flex: 1 }}>{typeof label === "string" ? <Txt>{label}</Txt> : label}{hint && <Txt size={13} dim>{hint}</Txt>}</View></Pressable>;
}
/** قائمة اختيار تُفتح من الأسفل، مع بحث حين تطول. empty: نص «بلا اختيار»، وبدونه الاختيار إلزامي */
export function Select({ label, hint, value, options, onChange, empty, optional, compact }: { label: string; hint?: string; value: string; options: Opt[]; onChange(v: string): void; empty?: string; optional?: boolean; compact?: boolean }) {
  const { t } = useT(), c = useC(), box = useBox(), [open, setOpen] = useState(false), [q, setQ] = useState(""), cur = options.find((o) => o.value === value);
  const norm = (s: string) => s.toLowerCase().replace(/[أإآ]/g, "ا"), list = [...(empty !== undefined ? [{ value: "", label: empty }] : []), ...options].filter((o) => norm(o.label).includes(norm(q.trim())));
  const done = (v?: string) => { setOpen(false); setQ(""); if (v !== undefined) onChange(v); };
  return <View style={{ gap: 4, flexShrink: 1 }}>{!compact && <Label label={label} optional={optional} />}
    <Pressable accessibilityRole="button" accessibilityLabel={`${label}: ${cur?.label ?? empty ?? t("c.choose")}`} onPress={() => setOpen(true)} style={[box, { flexDirection: "row", alignItems: "center", gap: 8 }]}><Txt numberOfLines={1} style={{ flexShrink: 1, flexGrow: compact ? 0 : 1 }} dim={!cur && !compact}>{cur?.label ?? empty ?? t("c.choose")}</Txt><Icon name="down" size={18} color={c.dim} /></Pressable>
    {hint && <Txt size={13} dim>{hint}</Txt>}
    {open && <Sheet title={label} close={() => done()} list>{options.length > 8 && <View style={{ paddingHorizontal: PAD, paddingBottom: 8 }}><SearchBox label={t("c.search")} value={q} onChange={setQ} onGo={() => {}} /></View>}
      <FlatList data={list} keyExtractor={(o) => o.value} keyboardShouldPersistTaps="handled" initialNumToRender={20} renderItem={({ item: o }) => <Pressable accessibilityRole="button" accessibilityState={{ selected: o.value === value }} onPress={() => done(o.value)} style={({ pressed }) => ({ flexDirection: "row", gap: 8, minHeight: 48, alignItems: "center", paddingHorizontal: PAD, backgroundColor: pressed ? c.soft : "transparent" })}><Txt style={{ flex: 1 }} w={o.value === value ? 700 : 400}>{o.label}</Txt>{o.value === value && <Icon name="check" size={20} color={c.main} />}</Pressable>} /></Sheet>}
  </View>;
}
export function SearchBox({ label, value, onChange, onGo }: { label: string; value: string; onChange(v: string): void; onGo(): void }) {
  const { rtl } = useT(), c = useC(), box = useBox();
  return <View style={[box, { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 0, paddingStart: 12, paddingEnd: 4 }]}><TextInput accessibilityLabel={label} placeholder={label} placeholderTextColor={c.dim} value={value} onChangeText={onChange} onSubmitEditing={onGo} returnKeyType="search" maxLength={100} style={{ flex: 1, minWidth: 0, height: 46, color: c.ink, fontFamily: FONT[400], fontSize: 16, textAlign: rtl ? "right" : "left" }} /><IconBtn name="search" label={label} onPress={onGo} /></View>;
}

export function Sheet({ title, close, children, list }: { title: string; close(): void; children: ReactNode; /** المحتوى قائمة تمرّر نفسها */ list?: boolean }) {
  const { t, rtl } = useT(), c = useC(), ins = useSafeAreaInsets(), body = { padding: PAD, paddingTop: 4, paddingBottom: PAD + ins.bottom, gap: 14 };
  return <Modal visible transparent animationType="slide" onRequestClose={close} statusBarTranslucent navigationBarTranslucent>
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1, justifyContent: "flex-end" }}><Pressable accessibilityLabel={t("c.close")} onPress={close} style={{ position: "absolute", top: 0, bottom: 0, start: 0, end: 0, backgroundColor: "rgba(15,8,30,.55)" }} />
      <View style={{ direction: rtl ? "rtl" : "ltr", backgroundColor: c.paper, borderTopLeftRadius: 16, borderTopRightRadius: 16, maxHeight: "88%", marginTop: ins.top + 24, paddingBottom: list ? ins.bottom : 0, flexShrink: 1 }}>
        <View style={{ flexDirection: "row", alignItems: "center", paddingStart: PAD, paddingEnd: 6, paddingVertical: 8 }}><H style={{ flex: 1 }}>{title}</H><IconBtn name="x" label={t("c.close")} onPress={close} /></View>
        {list ? children : <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={body}>{children}</ScrollView>}</View></KeyboardAvoidingView></Modal>;
}

/** شاشة بترويسة. of: السحب للأسفل يعيد تحميلها. foot: شريط ثابت أسفلها */
export function Screen({ title, right, back = true, of, foot, children, flush, top, raw, night, page }: { /** خلفية رمادية تبرز البطاقات */ page?: boolean; /** محتوى يمرّر نفسه، كالمحادثة */ raw?: boolean; /** ترويسة الشارع الليلي */ night?: boolean; title?: string; right?: ReactNode; back?: boolean; of?: { reload(): Promise<unknown> }; foot?: ReactNode; children: ReactNode; /** بلا هوامش */ flush?: boolean; /** محتوى يحل محل العنوان */ top?: ReactNode }) {
  const { t, rtl } = useT(), c = useC(), ins = useSafeAreaInsets(), [pull, setPull] = useState(false);
  return <View style={{ flex: 1, backgroundColor: page ? c.page : c.paper, direction: rtl ? "rtl" : "ltr" }}><KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
    <View style={{ paddingTop: ins.top + 4, paddingHorizontal: back ? 6 : PAD, paddingBottom: 4, flexDirection: "row", alignItems: "center", gap: 4, minHeight: ins.top + 52, backgroundColor: night ? NIGHT.bg : c.paper }}>
      {back && <IconBtn name="back" flip={rtl} label={t("c.back")} onPress={() => (router.canGoBack() ? router.back() : router.replace("/"))} />}{top ?? <H numberOfLines={1} style={{ flex: 1 }}>{title}</H>}{right}</View>
    {raw ? <View style={{ flex: 1, width: "100%", maxWidth: 760, alignSelf: "center", paddingBottom: back ? ins.bottom : 0 }}>{children}</View> : <ScrollView style={{ flex: 1 }} keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: flush ? 0 : PAD, paddingTop: flush ? 0 : 8, paddingBottom: 40, gap: 16, width: "100%", maxWidth: 760, alignSelf: "center" }}
      refreshControl={of && <RefreshControl refreshing={pull} onRefresh={() => { setPull(true); void of.reload().finally(() => setPull(false)); }} tintColor={c.main} colors={[c.main]} />}>{children}</ScrollView>}
    {foot && <View style={{ backgroundColor: c.paper, borderTopWidth: 1, borderColor: c.line, padding: 12, paddingHorizontal: PAD, paddingBottom: 12 + (back ? ins.bottom : 0), gap: 8 }}>{foot}</View>}</KeyboardAvoidingView></View>;
}

export function ErrorNote({ error }: { error: unknown }) { const { err } = useT(), c = useC(); return error ? <View accessibilityRole="alert" accessibilityLiveRegion="polite" style={{ backgroundColor: c.badBg, borderRadius: 8, padding: 12 }}><Txt color={c.bad}>{err(error)}</Txt></View> : null; }
export function Note({ children, bad }: { children: ReactNode; bad?: boolean }) { const c = useC(); return <View style={{ backgroundColor: bad ? c.badBg : c.note, borderRadius: 8, padding: 12, gap: 6 }}>{typeof children === "string" ? <Txt color={bad ? c.bad : undefined}>{children}</Txt> : children}</View>; }
export function Tag({ children, tone = "plain" }: { children: string; tone?: "good" | "bad" | "plain" }) { const c = useC(); return <View style={{ backgroundColor: tone === "good" ? c.good : tone === "bad" ? c.badBg : c.street, borderRadius: 20, paddingHorizontal: 10, paddingVertical: 2, alignSelf: "flex-start" }}><Txt size={13} w={500} color={tone === "good" ? c.onGood : tone === "bad" ? c.bad : c.ink}>{children}</Txt></View>; }
export function Empty({ text, action, onAction }: { text: string; action?: string; onAction?(): void }) { return <View style={{ alignItems: "center", gap: 14, paddingVertical: 48, paddingHorizontal: PAD }}><Txt center dim>{text}</Txt>{action && onAction && <Btn title={action} onPress={onAction} />}</View>; }
export function Load<T>({ of, children }: { of: Loaded<T>; children(d: T): ReactNode }) {
  const { t } = useT(), c = useC();
  if (of.data !== undefined) return <>{children(of.data)}</>;
  if (of.error) return <View style={{ gap: 12, padding: PAD }}><ErrorNote error={of.error} /><Btn title={t("c.retry")} onPress={() => void of.reload()} /></View>;
  return <ActivityIndicator accessibilityLabel={t("c.loading")} color={c.main} size="large" style={{ marginVertical: 48 }} />;
}
export function More({ of }: { of: { data?: { nextCursor: string | null }; busy: boolean; moreError: unknown; more(): Promise<void> } }) { const { t } = useT(); return of.data?.nextCursor ? <View style={{ gap: 8, alignItems: "center" }}><ErrorNote error={of.moreError} /><Btn title={t("c.more")} busy={of.busy} onPress={() => void of.more()} /></View> : null; }
export function Img({ url, size, style, label }: { url?: string | null; size?: number; style?: object; label?: string }) { const c = useC(), s = [{ backgroundColor: c.street, borderRadius: 6 }, size ? { width: size, height: size * 1.25 } : null, style]; return url ? <Image source={url} contentFit="cover" transition={120} accessibilityLabel={label} style={s} /> : <View style={s} />; }
export const Line = ({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) => { const c = useC(); return <View style={[{ borderBottomWidth: 1, borderColor: c.line, paddingVertical: 12, gap: 8 }, style]}>{children}</View>; };
export const Row = ({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) => <View style={[{ flexDirection: "row", gap: 10, alignItems: "center", flexWrap: "wrap" }, style]}>{children}</View>;
export const Sum = ({ k, v, bold }: { k: ReactNode; v: string; bold?: boolean }) => <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 12 }}><Txt w={bold ? 700 : 400} style={{ flexShrink: 1 }}>{k}</Txt><Txt w={bold ? 700 : 400}>{v}</Txt></View>;

const Toasts = createContext<(s: string) => void>(() => {});
export const useToast = () => useContext(Toasts);
export function ToastProvider({ children }: { children: ReactNode }) {
  const [m, set] = useState(""), timer = useRef<ReturnType<typeof setTimeout>>(undefined), c = useC(), ins = useSafeAreaInsets();
  const show = useCallback((s: string) => { clearTimeout(timer.current); set(s); timer.current = setTimeout(() => set(""), 3500); }, []);
  return <Toasts.Provider value={show}>{children}{!!m && <View pointerEvents="none" style={{ position: "absolute", start: 0, end: 0, bottom: ins.bottom + 90, alignItems: "center", paddingHorizontal: PAD }}><View accessibilityLiveRegion="polite" testID="toast" style={{ backgroundColor: c.ink, borderRadius: 8, paddingHorizontal: 16, paddingVertical: 10 }}><Txt color={c.paper}>{m}</Txt></View></View>}</Toasts.Provider>;
}
export const useOptions = (f: () => Opt[], key: string) => useMemo(f, [key]); // eslint-disable-line react-hooks/exhaustive-deps, react-hooks/use-memo

/** بطاقة بيضاء على خلفية الصفحة */
export const Card = ({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) => { const c = useC(); return <View style={[{ backgroundColor: c.card, borderRadius: 12, padding: 14, gap: 12 }, style]}>{children}</View>; };
export function Chip({ title, on, onPress, icon, path }: { title: string; on?: boolean; onPress(): void; icon?: IconName; path?: string }) {
  const c = useC(), fg = on ? c.onMain : c.ink;
  return <Pressable accessibilityRole="button" accessibilityState={{ selected: !!on }} onPress={onPress} hitSlop={{ top: 4, bottom: 4 }} style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 6, minHeight: 38, paddingHorizontal: 14, borderRadius: 19, borderWidth: 1, borderColor: on ? c.main : c.line, backgroundColor: on ? c.main : pressed ? c.soft : c.card })}>{(icon || path) && <Icon name={icon} path={path} size={17} color={fg} />}<Txt size={14} w={500} color={fg}>{title}</Txt></Pressable>;
}
const StarRow = ({ size, color }: { size: number; color: string }) => <Svg width={size * 5} height={size} viewBox="0 0 120 24">{[0, 1, 2, 3, 4].map((i) => <Path key={i} d={STAR} fill={color} transform={`translate(${i * 24} 0)`} />)}</Svg>;
/** خمس نجوم مملوءة بقدر المتوسط */
export function Stars({ value, size = 16 }: { value: number; size?: number }) {
  const { t } = useT(), c = useC();
  return <View accessible accessibilityRole="image" accessibilityLabel={t("review.stars", { n: value })} style={{ width: size * 5, height: size, direction: "ltr" }}><StarRow size={size} color={c.line} /><View style={{ position: "absolute", top: 0, left: 0, height: size, width: size * value, overflow: "hidden" }}><StarRow size={size} color={c.gold} /></View></View>;
}
/** نجمة ورقم: للبطاقات الضيقة */
export function Score({ value, count, size = 13 }: { value: number | null; count?: number; size?: number }) {
  const { t } = useT(), c = useC();
  return value === null ? null : <View accessible accessibilityLabel={t("review.stars", { n: value })} style={{ flexDirection: "row", alignItems: "center", gap: 3 }}><Svg width={size + 1} height={size + 1} viewBox="0 0 24 24"><Path d={STAR} fill={c.gold} /></Svg><Txt size={size} w={500}>{value}</Txt>{count !== undefined && <Txt size={size} dim>({count})</Txt>}</View>;
}
/** اختيار الدرجة */
export function RatePick({ value, onChange, size = 34 }: { value: number; onChange(n: number): void; size?: number }) {
  const { t } = useT(), c = useC();
  return <View accessibilityRole="radiogroup" style={{ flexDirection: "row" }}>{[1, 2, 3, 4, 5].map((n) => <Pressable key={n} accessibilityRole="radio" accessibilityLabel={t("review.star", { n })} accessibilityState={{ checked: value === n }} onPress={() => onChange(n)} style={{ minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center" }}><Svg width={size} height={size} viewBox="0 0 24 24"><Path d={STAR} fill={n <= value ? c.gold : c.line} /></Svg></Pressable>)}</View>;
}
/** عنوان قسم مع «عرض الكل» */
export function Section({ title, onAll, color, children }: { title: string; onAll?(): void; color?: string; children: ReactNode }) {
  const { t, rtl } = useT(), c = useC(), fg = color ?? c.main;
  return <View style={{ gap: 10 }}><View style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: PAD - 4, minHeight: 36 }}><H size={19} style={{ flex: 1 }} color={color}>{title}</H>{onAll && <Pressable accessibilityRole="link" accessibilityLabel={`${t("home.all")}: ${title}`} onPress={onAll} hitSlop={8} style={{ flexDirection: "row", alignItems: "center", gap: 2 }}><Txt size={14} w={500} color={fg}>{t("home.all")}</Txt><Icon name="next" flip={rtl} size={16} color={fg} /></Pressable>}</View>{children}</View>;
}
/** سطر في قائمة الحساب */
export function MenuRow({ icon, title, sub, onPress, badge, last }: { icon: IconName; title: string; sub?: string; onPress(): void; badge?: number; last?: boolean }) {
  const { rtl } = useT(), c = useC();
  return <Pressable accessibilityRole="link" onPress={onPress} style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 54, opacity: pressed ? 0.6 : 1, borderBottomWidth: last ? 0 : 1, borderColor: c.line })}><Icon name={icon} color={c.main} /><View style={{ flex: 1 }}><Txt w={500}>{title}</Txt>{!!sub && <Txt size={13} dim>{sub}</Txt>}</View>{!!badge && <View style={{ minWidth: 22, height: 22, borderRadius: 11, paddingHorizontal: 6, backgroundColor: c.gold, alignItems: "center", justifyContent: "center" }}><Text style={{ fontFamily: FONT[700], fontSize: 12, lineHeight: 18, color: "#1b1033" }}>{badge}</Text></View>}<Icon name="next" flip={rtl} size={18} color={c.dim} /></Pressable>;
}
