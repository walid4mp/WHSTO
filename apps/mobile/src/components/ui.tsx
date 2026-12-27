import { createContext, useCallback, useContext, useId, useRef, useState, type ReactNode } from "react";
import { ActivityIndicator, Animated, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View, useWindowDimensions, type PressableProps, type StyleProp, type TextInputProps, type TextProps, type TextStyle, type ViewProps, type ViewStyle } from "react-native";
import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { C, F, FONT, G, R, S, glow, hexA } from "../lib/theme";
import { useI18n } from "../lib/i18n";
import { errorText } from "../lib/errors";
import { abs } from "../lib/api";
import { Icon } from "./Icon";
import { Appear, LivePulse, Pressy, Shimmer, Spin, Spinner } from "./motion";
import Svg, { Circle, Defs, LinearGradient as SvgLinear, Path as SvgPath, Stop } from "react-native-svg";
import { BADGE_GLYPHS, SEAL_PATH, txt, typeOf, useVerificationTypes } from "../lib/verification";
import { router } from "expo-router";
import { useAvatarStatus, type AvatarStatus as AvatarStatusT } from "../lib/avatarStatus";
import { useMotion } from "../lib/motion";
import { useComposerInset } from "../lib/keyboard";

/* ───────────── النصوص ───────────── */
type TxtVariant = "body" | "muted" | "faint" | "title" | "h1" | "h2" | "small" | "bold" | "label";
const TXT: Record<TxtVariant, () => TextStyle> = {
  body: () => ({ fontFamily: FONT.regular, fontSize: F.md, lineHeight: 24, color: C.text }),
  muted: () => ({ fontFamily: FONT.regular, fontSize: F.sm, lineHeight: 21, color: C.muted }),
  faint: () => ({ fontFamily: FONT.regular, fontSize: F.xs, lineHeight: 18, color: C.faint }),
  small: () => ({ fontFamily: FONT.regular, fontSize: F.sm, lineHeight: 21, color: C.text }),
  bold: () => ({ fontFamily: FONT.bold, fontSize: F.md, lineHeight: 24, color: C.text }),
  label: () => ({ fontFamily: FONT.semibold, fontSize: F.sm, lineHeight: 20, color: C.muted }),
  title: () => ({ fontFamily: FONT.bold, fontSize: F.lg, lineHeight: 28, color: C.text }),
  h2: () => ({ fontFamily: FONT.bold, fontSize: F.xl, lineHeight: 32, color: C.text }),
  h1: () => ({ fontFamily: FONT.bold, fontSize: F.xxl, lineHeight: 42, color: C.text }),
};
/** نص بخط الهوية ويحترم اتجاه اللغة */
export function Txt({ style, variant = "body", ...p }: TextProps & { variant?: TxtVariant }) {
  const { rtl } = useI18n();
  return <Text {...p} style={[TXT[variant](), { textAlign: rtl ? "right" : "left", writingDirection: rtl ? "rtl" : "ltr" }, style]} />;
}

/* ───────────── تدرّج ───────────── */
export function Gradient({ colors = G.primary, style, children, horizontal = true }: { colors?: readonly [string, string, ...string[]]; style?: StyleProp<ViewStyle>; children?: ReactNode; horizontal?: boolean }) {
  return <LinearGradient colors={colors} start={{ x: 0, y: 0 }} end={horizontal ? { x: 1, y: 1 } : { x: 0, y: 1 }} style={style}>{children}</LinearGradient>;
}

/* ───────────── الأزرار ───────────── */
type BtnKind = "primary" | "secondary" | "ghost" | "danger" | "gold" | "blue" | "plain";
export function Button({ title, kind = "primary", loading, icon, style, small, disabled, full, ...p }: Omit<PressableProps, "style" | "children"> & { title: string; kind?: BtnKind; loading?: boolean; icon?: string; style?: StyleProp<ViewStyle>; small?: boolean; full?: boolean }) {
  const off = disabled || loading;
  const h = small ? 38 : 52;
  const grad = kind === "primary" ? G.primary : kind === "gold" ? G.gold : kind === "blue" ? G.brand : null;
  const fg = kind === "gold" ? "#2A1A00" : kind === "danger" ? C.danger : kind === "secondary" || kind === "ghost" || kind === "plain" ? C.text : C.onPrimary;
  const content = loading ? <ActivityIndicator color={fg} /> : (
    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "center", gap: S(1) }}>
      {icon && <Icon name={icon} size={small ? 16 : 20} color={fg} />}
      <Text style={{ color: fg, fontFamily: FONT.bold, fontSize: small ? F.sm : F.md }} numberOfLines={1}>{title}</Text>
    </View>
  );
  const shape: ViewStyle = { height: h, borderRadius: R.pill, paddingHorizontal: small ? S(2) : S(3), alignItems: "center", justifyContent: "center", alignSelf: full ? "stretch" : undefined };
  return (
    <Pressy accessibilityRole="button" accessibilityState={{ disabled: !!off, busy: !!loading }} disabled={off} scaleTo={0.97} {...p}
      style={[{ borderRadius: R.pill, opacity: off ? 0.5 : 1 }, grad && !off ? glow(kind === "gold" ? C.gold : C.glow, small ? 10 : 16, 0.4) : null, style]}>
      {grad
        ? <Gradient colors={grad} style={shape}>{content}</Gradient>
        : <View style={[shape, kind === "secondary" && { backgroundColor: C.surface2, borderWidth: 1, borderColor: C.border }, kind === "danger" && { backgroundColor: C.dangerSoft, borderWidth: 1, borderColor: hexA(C.danger, 0.4) }, kind === "ghost" && { backgroundColor: C.purpleSoft }]}>{content}</View>}
    </Pressy>
  );
}

export function IconButton({ name, onPress, label, color, size = 22, fill, badge, filled, disabled, testID }: { name: string; onPress?: () => void; label: string; color?: string; size?: number; fill?: boolean; badge?: number; filled?: boolean; disabled?: boolean; testID?: string }) {
  const { rtl } = useI18n();
  return (
    <Pressy testID={testID} onPress={onPress} disabled={disabled} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled: !!disabled }} hitSlop={6} scaleTo={0.86}
      pressedBg={[filled ? C.surface2 : hexA(C.surface3, 0), C.surface3]}
      style={[{ width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center", opacity: disabled ? 0.4 : 1 }, filled && { backgroundColor: C.surface2, borderWidth: 1, borderColor: C.border }]}>
      <Icon name={name} size={size} color={color ?? C.text} fill={fill} flip={rtl && (name === "arrow" || name === "send")} />
      {!!badge && <View style={{ position: "absolute", top: 4, end: 2, minWidth: 18, height: 18, borderRadius: 9, backgroundColor: C.pink, alignItems: "center", justifyContent: "center", paddingHorizontal: 4, borderWidth: 2, borderColor: C.bg }}>
        <Text style={{ color: "#fff", fontSize: 10, fontFamily: FONT.bold }}>{badge > 99 ? "99+" : badge}</Text>
      </View>}
    </Pressy>
  );
}

/* ───────────── الحقول ───────────── */
export function Field({ label, error, hint, style, icon, right, multiline, ...p }: TextInputProps & { label?: string; error?: string | null; hint?: string; icon?: string; right?: ReactNode }) {
  const { rtl } = useI18n();
  const [focus, setFocus] = useState(false);
  return (
    <View style={{ gap: S(0.75) }}>
      {label && <Txt variant="label">{label}</Txt>}
      {/* collapsable={false} ضروري على Android (المعمارية الجديدة Fabric): توهّج التركيز يضيف elevation وshadowColor،
          وهذا يغيّر "سياق التكديس" للحاوية فيُعاد تركيب حقل الإدخال الأصلي داخلها، فيفقد التركيز وينتقل Android
          إلى الحقل التالي (المؤشر يقفز بين الحقول). تثبيت الحاوية كعرض أصلي دائم يمنع ذلك نهائياً. */}
      <View collapsable={false} style={[{ flexDirection: "row", alignItems: multiline ? "flex-start" : "center", minHeight: 52, borderRadius: R.md, borderWidth: 1, borderColor: error ? C.danger : focus ? C.purple : C.border, backgroundColor: C.surface, paddingHorizontal: S(1.5), gap: S(1) }, focus && !error && glow(C.purple, 10, 0.25)]}>
        {icon && <View style={{ paddingTop: multiline ? 14 : 0 }}><Icon name={icon} size={20} color={focus ? C.violet : C.faint} /></View>}
        <TextInput placeholderTextColor={C.faint} selectionColor={C.purple} multiline={multiline} {...p} accessibilityLabel={p.accessibilityLabel ?? label}
          onFocus={(e) => { setFocus(true); p.onFocus?.(e); }} onBlur={(e) => { setFocus(false); p.onBlur?.(e); }}
          style={[{ flex: 1, color: C.text, fontFamily: FONT.regular, fontSize: F.md, paddingVertical: multiline ? 14 : 0, minHeight: multiline ? 96 : 50, textAlign: rtl ? "right" : "left", textAlignVertical: multiline ? "top" : "center" }, style as StyleProp<TextStyle>]} />
        {right}
      </View>
      {!!error && <Txt variant="small" style={{ color: C.danger }} accessibilityLiveRegion="polite">{error}</Txt>}
      {!error && hint && <Txt variant="faint">{hint}</Txt>}
    </View>
  );
}

/* ───────────── الصور الشخصية والشارات ───────────── */
/**
 * الصورة الشخصية الموحّدة (WHSTOAvatar)، مطابقة للموقع. مع userId تعرض الحالة الحقيقية من المخزن المشترك (lib/avatarStatus):
 *  - حلقة القصة: مقطع لكل قصة نشطة، الملوّن لم يُشاهَد والرمادي شوهد؛ لا حلقة دون قصة.
 *  - حلقة «مباشر» حمراء نابضة مع شارة عندما يبث أو يتحدث في غرفة صوتية.
 *  - النقطة الخضراء للمتصل الآن (بحسب خصوصيته وما لم يكن بينكما حظر).
 * المباشر هو الحلقة الخارجية والقصة داخلية معه، والنقطة تبقى دائماً (تنتقل للأعلى مع شارة المباشر).
 * الضغط يفتح البث أولاً ثم القصة؛ دونهما يمر الضغط إلى العنصر الأب كما كان.
 * من دون userId يبقى السلوك القديم كما هو تماماً (ring وonline يدويان).
 */
export function Avatar(props: { uri?: string | null; name?: string | null; size?: number; ring?: "story" | "seen" | "live" | "vip"; online?: boolean;
  userId?: string | null; showOnline?: boolean; showStory?: boolean; showLive?: boolean; open?: boolean;
  status?: Partial<Pick<AvatarStatusT, "story" | "live" | "online">> }) {
  return props.userId ? <StatusAvatar {...props} userId={props.userId} /> : <PlainAvatar {...props} />;
}

function AvatarImage({ uri, name, size }: { uri?: string | null; name?: string | null; size: number }) {
  const initials = (name ?? "?").trim().slice(0, 1).toUpperCase();
  // صورة لم تعد متاحة (حُذف ملفها أو تعذّر تحميلها): تظهر الأحرف الأولى بدل دائرة فارغة
  const [failed, setFailed] = useState<string | null>(null);
  return uri && failed !== uri
    ? <Image source={{ uri: abs(uri) }} onError={() => setFailed(uri)} style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: C.surface2 }} contentFit="cover" transition={150} accessibilityIgnoresInvertColors />
    : <Gradient colors={G.brand} style={{ width: size, height: size, borderRadius: size / 2, alignItems: "center", justifyContent: "center" }}><Text style={{ color: "#fff", fontFamily: FONT.bold, fontSize: size * 0.4 }}>{initials}</Text></Gradient>;
}

const LIVE_RED = "#FF2D55";
const SEEN_GREY = "#8A8F98";
function StatusAvatar({ uri, name, size = 40, online, ring, userId, showOnline = true, showStory = true, showLive = true, open = true, status: given }: Parameters<typeof Avatar>[0] & { userId: string }) {
  const { t } = useI18n();
  const gid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const fromStore = useAvatarStatus(userId);
  const st = fromStore ?? (given ? { userId, online: given.online ?? null, story: given.story ?? null, live: given.live ?? null } : undefined);
  const isOnline = showOnline && (st ? st.online === true : !!online);
  const live = showLive ? st?.live ?? null : null;
  const story = showStory ? st?.story ?? (ring === "story" ? { total: 1, unseen: 1 } : ring === "seen" ? { total: 1, unseen: 0 } : null) : null;
  const small = size < 30;
  const sw = Math.max(1.5, Math.min(3.5, size * 0.055)), gap = Math.max(1, size * 0.03);
  const liveRing = !!live, storyRing = !!story && !(liveRing && small);
  const rings = (liveRing ? 1 : 0) + (storyRing ? 1 : 0);
  const inset = rings * (sw + gap);
  const c = size / 2, rLive = c - sw / 2, rStory = liveRing ? rLive - sw - gap : c - sw / 2;
  const badge = liveRing && size >= 36;
  const segs = story ? Math.min(story.total, 12) : 0;
  const seenSegs = story ? Math.round((segs * (story.total - story.unseen)) / Math.max(1, story.total)) : 0;
  const circ = 2 * Math.PI * rStory, gapLen = segs > 1 ? Math.min(circ / Math.max(1, segs) / 3, sw * 1.6) : 0, segLen = segs ? circ / segs - gapLen : 0;
  const actionable = open && (!!live || !!story);
  const dot = Math.max(9, size * 0.24);
  const go = () => {
    if (live) router.push((live.kind === "video" ? `/live/${live.id}` : `/rooms/${live.id}`) as never);
    else router.push(`/story/${userId}` as never);
  };
  const data = { user: userId, online: isOnline ? "1" : "0", story: story ? (story.unseen ? "unseen" : "seen") : "none", storyTotal: String(story?.total ?? 0), storyUnseen: String(story?.unseen ?? 0), live: live?.kind ?? "none" };
  const body = (
    <>
      {rings > 0 && (
        <Svg width={size} height={size} style={StyleSheet.absoluteFill} pointerEvents="none">
          <Defs><SvgLinear id={`g${gid}`} x1="0" y1="1" x2="1" y2="0"><Stop offset="0" stopColor="#FFB547" /><Stop offset="0.5" stopColor="#FF3D8B" /><Stop offset="1" stopColor="#8B5CF6" /></SvgLinear></Defs>
          {liveRing && <Circle cx={c} cy={c} r={rLive} fill="none" stroke={LIVE_RED} strokeWidth={sw} />}
          {storyRing && Array.from({ length: segs }, (_, i) => (
            <Circle key={i} cx={c} cy={c} r={rStory} fill="none" strokeWidth={sw} strokeLinecap={segs > 1 ? "round" : "butt"}
              stroke={i < seenSegs ? SEEN_GREY : `url(#g${gid})`} strokeDasharray={`${segLen} ${circ - segLen}`} strokeDashoffset={-(i * (circ / segs)) + circ / 4 - gapLen / 2} />
          ))}
        </Svg>
      )}
      {liveRing && <LivePulse color={LIVE_RED} width={sw} />}
      <View style={{ position: "absolute", top: inset, left: inset }}><AvatarImage uri={uri} name={name} size={size - inset * 2} /></View>
      {badge && (
        <View pointerEvents="none" style={{ position: "absolute", bottom: -3, left: 0, right: 0, alignItems: "center" }} testID="avatar-live-badge">
          <View style={{ backgroundColor: LIVE_RED, borderRadius: 4, paddingHorizontal: 5, paddingVertical: 1, borderWidth: 2, borderColor: C.bg }}>
            <Text style={{ color: "#fff", fontFamily: FONT.bold, fontSize: Math.max(8, Math.min(11, size * 0.17)), letterSpacing: 0.4 }}>{t("avatarStatus.live")}</Text>
          </View>
        </View>
      )}
      {isOnline && <View pointerEvents="none" testID="avatar-online" style={{ position: "absolute", ...(badge ? { top: size * 0.04 } : { bottom: size * 0.04 }), end: size * 0.04, width: dot, height: dot, borderRadius: 99, backgroundColor: C.success, borderWidth: 2, borderColor: C.bg }} />}
    </>
  );
  // بلا قصة ولا بث: تبقى زخرفة VIP اليدوية كما كانت (مع النقطة الخضراء الحقيقية)
  if (!rings && ring === "vip") return <View testID="avatar" {...({ dataSet: data } as object)}><PlainAvatar uri={uri} name={name} size={size} ring="vip" online={isOnline} /></View>;
  const box = { width: size, height: size };
  const label = live ? (live.kind === "video" ? t("avatarStatus.openLive") : t("avatarStatus.openRoom")) : story ? t("avatarStatus.openStory") : undefined;
  // dataSet: سمات data-* على نسخة الويب (للاختبارات)، ولا أثر لها على أندرويد
  const ds = { dataSet: data } as object;
  return actionable
    ? <Pressable onPress={go} hitSlop={4} accessibilityRole="button" accessibilityLabel={`${name ?? ""} · ${label}`} testID="avatar" {...ds} style={box}>{body}</Pressable>
    : <View testID="avatar" {...ds} style={box}>{body}</View>;
}

function PlainAvatar({ uri, name, size = 40, ring, online }: Parameters<typeof Avatar>[0]) {
  const inner = <AvatarImage uri={uri} name={name} size={size} />;
  const dot = online ? <View style={{ position: "absolute", bottom: 0, end: 0, width: Math.max(10, size * 0.26), height: Math.max(10, size * 0.26), borderRadius: 99, backgroundColor: C.success, borderWidth: 2, borderColor: C.bg }} /> : null;
  if (!ring) return <View>{inner}{dot}</View>;
  const pad = size > 48 ? 3 : 2;
  const colors = ring === "live" ? G.live : ring === "vip" ? G.gold : ring === "seen" ? ([C.surface3, C.surface3] as const) : G.ring;
  // حلقة القصة غير المشاهدة تدور دورة واحدة عند ظهورها، وحلقة البث المباشر تدور بضع دورات ثم تهدأ (حفاظاً على البطارية)
  if (ring === "story" || ring === "live") return (
    <View>
      <View style={{ padding: pad, borderRadius: 999 }}>
        <Spin style={StyleSheet.absoluteFill} duration={ring === "live" ? 2400 : 1100} iterations={ring === "live" ? 3 : 1} easing={ring === "live" ? "linear" : "ease-out"}>
          <Gradient colors={colors} style={{ flex: 1, borderRadius: 999 }} />
        </Spin>
        <View style={{ padding: pad, borderRadius: 999, backgroundColor: C.bg }}>{inner}</View>
      </View>
      {dot}
    </View>
  );
  return (
    <View>
      <Gradient colors={colors} style={{ padding: pad, borderRadius: 999 }}>
        <View style={{ padding: pad, borderRadius: 999, backgroundColor: C.bg }}>{inner}</View>
      </Gradient>
      {dot}
    </View>
  );
}

/** شارة التوثيق: ختم بلون نوع التوثيق ورمزه كما تحددهما الإدارة؛ الاسم لقارئ الشاشة */
export function Verified({ type, size = 16 }: { type?: string | null; size?: number }) {
  const { locale } = useI18n();
  useVerificationTypes();
  if (!type) return null;
  const vt = typeOf(type);
  const color = vt?.color ?? C.blue;
  const g = BADGE_GLYPHS[vt?.icon ?? "check"] ?? BADGE_GLYPHS.check;
  return (
    <View accessible accessibilityRole="image" accessibilityLabel={vt ? txt(vt.name, locale) : "verified"} testID="verified-badge" {...({ dataSet: { type } } as object)} style={{ width: size, height: size }}>
      <Svg width={size} height={size} viewBox="0 0 24 24">
        <SvgPath d={SEAL_PATH} fill={color} stroke={color} strokeWidth={1.2} strokeLinejoin="round" />
        <SvgPath d={g.d} fill={g.fill ? "#fff" : "none"} stroke="#fff" strokeWidth={g.fill ? 0.6 : 2} strokeLinecap="round" strokeLinejoin="round" />
      </Svg>
    </View>
  );
}
export function VipBadge({ label = "VIP" }: { label?: string }) {
  return <Gradient colors={G.gold} style={{ borderRadius: R.pill, paddingHorizontal: 8, paddingVertical: 2 }}><Text style={{ color: "#2A1A00", fontFamily: FONT.bold, fontSize: 11 }}>{label}</Text></Gradient>;
}

/* ───────────── البطاقات والتخطيط ───────────── */
export function Card({ children, style, glowing, padded = true }: { children: ReactNode; style?: StyleProp<ViewStyle>; glowing?: boolean; padded?: boolean }) {
  return <View style={[{ backgroundColor: C.surface, borderRadius: R.lg, padding: padded ? S(2) : 0, borderWidth: 1, borderColor: glowing ? C.borderStrong : C.border }, glowing && glow(C.glow, 16, 0.25), style]}>{children}</View>;
}
export function Row({ children, style, gap = 1, ...p }: ViewProps & { children: ReactNode; style?: StyleProp<ViewStyle>; gap?: number }) {
  return <View {...p} style={[{ flexDirection: "row", alignItems: "center", gap: S(gap) }, style]}>{children}</View>;
}
export function Divider({ style }: { style?: StyleProp<ViewStyle> }) {
  return <View style={[{ height: 1, backgroundColor: C.border }, style]} />;
}
export function Chip({ label, active, onPress, icon }: { label: string; active?: boolean; onPress?: () => void; icon?: string }) {
  const body = (
    <Row gap={0.75} style={{ height: 36, paddingHorizontal: S(1.75), borderRadius: R.pill }}>
      {icon && <Icon name={icon} size={16} color={active ? "#fff" : C.muted} />}
      <Text style={{ color: active ? "#fff" : C.muted, fontFamily: FONT.semibold, fontSize: F.sm }}>{label}</Text>
    </Row>
  );
  return (
    <Pressy onPress={onPress} accessibilityRole="tab" accessibilityState={{ selected: !!active }} aria-selected={!!active} scaleTo={0.94} haptics={onPress && !active ? "select" : undefined}>
      {active ? <Appear kind="fade"><Gradient colors={G.primary} style={{ borderRadius: R.pill }}>{body}</Gradient></Appear> : <View style={{ borderRadius: R.pill, backgroundColor: C.surface2, borderWidth: 1, borderColor: C.border }}>{body}</View>}
    </Pressy>
  );
}

/** صف بعنوان وشرح ومفتاح تشغيل (الإعدادات وخيارات المنشور) */
export function SwitchRow({ label, hint, value, onChange, disabled, style }: { label: string; hint?: string; value: boolean; onChange: (v: boolean) => void; disabled?: boolean; style?: StyleProp<ViewStyle> }) {
  return (
    <Row gap={2} style={[{ justifyContent: "space-between", minHeight: 48 }, style]}>
      <View style={{ flex: 1 }}><Txt>{label}</Txt>{hint ? <Txt variant="faint">{hint}</Txt> : null}</View>
      {/* في معاينة الويب ينفصل مقبض المفتاح عن مساره مع RTL، فنثبّت اتجاهه هناك فقط (المفتاح الأصلي على الهاتف سليم) */}
      <View style={Platform.OS === "web" ? { direction: "ltr" } : undefined}>
        <Switch value={value} onValueChange={onChange} disabled={disabled} trackColor={{ true: C.purple, false: C.surface2 }} thumbColor={C.text} {...({ activeThumbColor: C.text } as object)} accessibilityLabel={label} />
      </View>
    </Row>
  );
}

/* ───────────── حالات موحّدة: تحميل / هيكل / فارغ / خطأ ───────────── */
export function Loading({ label }: { label?: string }) {
  const { t } = useI18n();
  return <View style={stateBox} accessibilityLiveRegion="polite" accessibilityRole="progressbar"><Spinner size={40} /><Txt variant="muted" style={{ textAlign: "center" }}>{label ?? t("common.loading")}</Txt></View>;
}
/** هيكل تحميل لامع (بدل شاشة فارغة أثناء الجلب) */
export function Skeleton({ width = "100%", height = 16, radius = R.sm, style }: { width?: number | `${number}%`; height?: number; radius?: number; style?: StyleProp<ViewStyle> }) {
  return <Shimmer width={width} height={height} radius={radius} style={style} />;
}
/** هيكل قائمة (المحادثات، الإشعارات، المتابعون): صورة دائرية وسطران */
export function ListSkeleton({ rows = 6, avatar = 48 }: { rows?: number; avatar?: number }) {
  const { t } = useI18n();
  return (
    <View style={{ padding: S(2), gap: S(2) }} accessibilityRole="progressbar" accessibilityLabel={t("common.loading")}>
      {Array.from({ length: rows }, (_, i) => (
        <Row key={i} gap={1.5}>
          <Skeleton width={avatar} height={avatar} radius={avatar / 2} />
          <View style={{ flex: 1, gap: 8 }}><Skeleton width={i % 2 ? "40%" : "55%"} height={14} /><Skeleton width={i % 2 ? "75%" : "85%"} height={12} /></View>
        </Row>
      ))}
    </View>
  );
}
export function PostSkeleton() {
  return (
    <Card style={{ gap: S(1.5) }}>
      <Row gap={1.5}><Skeleton width={44} height={44} radius={22} /><View style={{ flex: 1, gap: 6 }}><Skeleton width="45%" height={14} /><Skeleton width="25%" height={12} /></View></Row>
      <Skeleton height={14} /><Skeleton width="80%" height={14} /><Skeleton height={180} radius={R.md} />
    </Card>
  );
}
export function Empty({ icon = "inbox", title, sub, action }: { icon?: string; title: string; sub?: string; action?: ReactNode }) {
  return (
    <View style={stateBox}>
      <Appear kind="zoom">
        <Gradient colors={[hexA(C.purple, 0.35), hexA(C.blue, 0.2)]} style={{ width: 84, height: 84, borderRadius: 42, alignItems: "center", justifyContent: "center" }}>
          <Icon name={icon} size={34} color={C.violet} />
        </Gradient>
      </Appear>
      <Txt variant="title" style={{ textAlign: "center" }}>{title}</Txt>
      {sub && <Txt variant="muted" style={{ textAlign: "center", maxWidth: 320 }}>{sub}</Txt>}
      {action}
    </View>
  );
}
export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const { t } = useI18n();
  return (
    <View style={stateBox} accessibilityRole="alert">
      <View style={{ width: 84, height: 84, borderRadius: 42, backgroundColor: C.dangerSoft, alignItems: "center", justifyContent: "center" }}><Icon name="alert" size={34} color={C.danger} /></View>
      <Txt variant="title" style={{ textAlign: "center" }}>{errorText(error, t)}</Txt>
      {onRetry && <Button title={t("common.retry")} kind="secondary" icon="refresh" onPress={onRetry} />}
    </View>
  );
}
const stateBox: ViewStyle = { alignItems: "center", justifyContent: "center", padding: S(4), gap: S(2), flexGrow: 1 };

export function Notice({ text, kind = "error" }: { text: string; kind?: "error" | "success" | "info" }) {
  const color = kind === "error" ? C.danger : kind === "success" ? C.success : C.blue;
  return (
    <Row accessibilityRole="alert" gap={1} style={{ borderRadius: R.md, padding: S(1.5), backgroundColor: hexA(color, 0.12), borderWidth: 1, borderColor: hexA(color, 0.4), alignItems: "flex-start" }}>
      <Icon name={kind === "success" ? "check" : kind === "info" ? "info" : "alert"} size={18} color={color} />
      <Txt variant="small" style={{ flex: 1 }}>{text}</Txt>
    </Row>
  );
}

/* ───────────── الشاشة والترويسة ───────────── */
export function Screen({ children, style, edges = ["top"], glowTop = true }: { children: ReactNode; style?: StyleProp<ViewStyle>; edges?: ("top" | "bottom")[]; glowTop?: boolean }) {
  const { rtl } = useI18n();
  const ins = useSafeAreaInsets();
  return (
    <View style={[{ flex: 1, backgroundColor: C.bg, direction: rtl ? "rtl" : "ltr", paddingTop: edges.includes("top") ? ins.top : 0, paddingBottom: edges.includes("bottom") ? ins.bottom : 0 }, style]}>
      {glowTop && <LinearGradient pointerEvents="none" colors={[hexA(C.purple, 0.22), hexA(C.purple, 0)]} style={{ position: "absolute", top: 0, start: 0, end: 0, height: 260 }} />}
      {children}
    </View>
  );
}
export function Header({ title, onBack, right, sub }: { title: string; onBack?: () => void; right?: ReactNode; sub?: string }) {
  const { t } = useI18n();
  return (
    <Row style={{ paddingHorizontal: S(1), minHeight: 56 }}>
      {onBack && <IconButton name="arrow" label={t("common.back")} onPress={onBack} />}
      <View style={{ flex: 1, paddingHorizontal: onBack ? 0 : S(1) }}>
        <Txt variant="title" numberOfLines={1} accessibilityRole="header">{title}</Txt>
        {sub && <Txt variant="faint" numberOfLines={1}>{sub}</Txt>}
      </View>
      {right}
    </Row>
  );
}

/** تبويبات على شكل كبسولات بتدرّج للنشط */
/** scroll: صف واحد يُمرَّر أفقياً بدل الالتفاف إلى سطر ثانٍ (للتبويبات الكثيرة مثل الملف الشخصي) */
export function Tabs<T extends string>({ value, onChange, items, scroll = false }: { value: T; onChange: (v: T) => void; items: { key: T; label: string; icon?: string }[]; scroll?: boolean }) {
  const { rtl } = useI18n();
  const chips = items.map((i) => <Chip key={i.key} label={i.label} icon={i.icon} active={value === i.key} onPress={() => onChange(i.key)} />);
  if (scroll) return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0, direction: rtl ? "rtl" : "ltr" }} contentContainerStyle={{ paddingHorizontal: S(2), paddingBottom: S(1), gap: S(1) }}>
      {chips}
    </ScrollView>
  );
  return (
    <Row style={{ paddingHorizontal: S(2), paddingBottom: S(1), flexWrap: "wrap" }} gap={1}>
      {chips}
    </Row>
  );
}

/* ───────────── قائمة إجراءات (خيارات المحتوى) ───────────── */
export type SheetAction = { label: string; icon?: string; destructive?: boolean; onPress: () => void };
export function ActionSheet({ visible, onClose, title, actions }: { visible: boolean; onClose: () => void; title?: string; actions: SheetAction[] }) {
  const ins = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const { t, rtl } = useI18n();
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <Pressable style={{ flex: 1, backgroundColor: C.overlay, justifyContent: "flex-end" }} onPress={onClose} accessibilityLabel={t("common.close")}>
        <Pressable onPress={() => {}} style={{ direction: rtl ? "rtl" : "ltr", backgroundColor: C.surface, borderTopLeftRadius: R.xl, borderTopRightRadius: R.xl, padding: S(2), paddingBottom: ins.bottom + S(2), gap: S(0.5), borderWidth: 1, borderColor: C.border }}>
          <View style={{ alignSelf: "center", width: 40, height: 4, borderRadius: 2, backgroundColor: C.surface3, marginBottom: S(1) }} />
          {title && <Txt variant="label" style={{ paddingHorizontal: S(1), paddingBottom: S(1) }}>{title}</Txt>}
          {/* قائمة طويلة (مثل أسباب الإبلاغ) تُمرَّر بدل أن تخرج عن الشاشة */}
          <ScrollView style={{ maxHeight: height * 0.6 }} bounces={false}>
            {actions.map((a) => (
              <Pressable key={a.label} accessibilityRole="button" onPress={() => { onClose(); a.onPress(); }}
                style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: S(1.5), minHeight: 52, paddingHorizontal: S(1.5), borderRadius: R.md, backgroundColor: pressed ? C.surface2 : "transparent" })}>
                {a.icon && <Icon name={a.icon} size={20} color={a.destructive ? C.danger : C.text} />}
                <Txt style={{ color: a.destructive ? C.danger : C.text, fontFamily: FONT.semibold }}>{a.label}</Txt>
              </Pressable>
            ))}
          </ScrollView>
          <Button title={t("common.cancel")} kind="secondary" onPress={onClose} style={{ marginTop: S(1) }} />
        </Pressable>
      </Pressable>
    </Modal>
  );
}

/* ───────────── لوحة سفلية عامة (نماذج قصيرة واختيارات) ───────────── */
export function Sheet({ onClose, title, children, scroll = true }: { onClose: () => void; title?: string; children: ReactNode; scroll?: boolean }) {
  const bottomInset = useComposerInset();
  const ins = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const { t, rtl } = useI18n();
  const { reduced } = useMotion();
  return (
    <Modal visible transparent animationType={reduced ? "fade" : "slide"} onRequestClose={onClose} statusBarTranslucent>
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
        <Pressable style={{ flex: 1, backgroundColor: C.overlay }} onPress={onClose} accessibilityLabel={t("common.close")} />
        <View style={{ direction: rtl ? "rtl" : "ltr", maxHeight: height * 0.88, backgroundColor: C.surface, borderTopLeftRadius: R.xl, borderTopRightRadius: R.xl, paddingTop: S(1), paddingBottom: bottomInset + S(2), borderWidth: 1, borderColor: C.border }}>
          <View style={{ alignSelf: "center", width: 40, height: 4, borderRadius: 2, backgroundColor: C.surface3, marginBottom: S(0.5) }} />
          <Row style={{ paddingHorizontal: S(2), paddingBottom: S(1) }}>
            <View style={{ flex: 1 }}>{title ? <Txt variant="title" numberOfLines={1} accessibilityRole="header">{title}</Txt> : null}</View>
            <IconButton name="x" label={t("common.close")} onPress={onClose} />
          </Row>
          {scroll
            ? <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: S(2), paddingBottom: S(1), gap: S(1.5) }}>{children}</ScrollView>
            : <View style={{ paddingHorizontal: S(2), gap: S(1.5), flexShrink: 1 }}>{children}</View>}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

/* ───────────── رسائل عابرة (Toast) ───────────── */
const ToastCtx = createContext<(msg: string) => void>(() => {});
export function ToastProvider({ children }: { children: ReactNode }) {
  const [msg, setMsg] = useState<string | null>(null);
  const [op] = useState(() => new Animated.Value(0));
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const ins = useSafeAreaInsets();
  const show = useCallback((m: string) => {
    setMsg(m);
    Animated.timing(op, { toValue: 1, duration: 160, useNativeDriver: true }).start();
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => Animated.timing(op, { toValue: 0, duration: 200, useNativeDriver: true }).start(() => setMsg(null)), 2800);
  }, [op]);
  return (
    <ToastCtx.Provider value={show}>
      {children}
      {msg && (
        <Animated.View pointerEvents="none" accessibilityLiveRegion="polite"
          style={[{ position: "absolute", start: S(3), end: S(3), bottom: ins.bottom + 96, backgroundColor: C.surface3, borderRadius: R.lg, padding: S(2), borderWidth: 1, borderColor: C.borderStrong, opacity: op, transform: [{ translateY: op.interpolate({ inputRange: [0, 1], outputRange: [12, 0] }) }] }, glow(C.glow, 14, 0.3)]}>
          <Text style={{ color: C.text, textAlign: "center", fontFamily: FONT.medium, fontSize: F.sm }}>{msg}</Text>
        </Animated.View>
      )}
    </ToastCtx.Provider>
  );
}
export const useToast = () => useContext(ToastCtx);
