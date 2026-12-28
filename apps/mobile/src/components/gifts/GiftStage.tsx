/**
 * مسرح الهدايا المركزي للتطبيق (نفس سلوك الموقع): نظام واحد يخدم البث والغرف الصوتية وغرف الألعاب والمحادثات والمنشورات والملف الشخصي.
 * - هدايا SVGA تُعرض واحدة تلو الأخرى (الكبيرة بملء الشاشة) مع صوتها المتزامن، والطابور محدود والأولوية للكبيرة.
 * - شريط لكل هدية (المرسل ← المستلم، الاسم، العدد، القيمة)، حتى 3 أشرطة، والمتتالية من المرسل نفسه تُدمج بعدّاد.
 * - الحدث نفسه لا يُعرض مرتين وإن وصل من مصدرين (الإرسال المحلي + الحدث اللحظي).
 * - عند تقليل الحركة: لا حركة SVGA؛ تظهر الأيقونة مع الشريط فقط.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Pressable, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import Animated, { FadeIn, FadeInUp, FadeOut, ZoomIn } from "react-native-reanimated";
import { Image } from "expo-image";
import Svg, { Defs, RadialGradient, Rect, Stop } from "react-native-svg";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { fmtNum } from "@whsto/i18n";
import { C, FONT, hexA } from "../../lib/theme";
import { useMotion } from "../../lib/motion";
import { useI18n } from "../../lib/i18n";
import { useAuth } from "../../lib/auth";
import { getSocket } from "../../lib/realtime";
import { giftAsset, giftSound, loadSvga, preloadSvga, type Prepared } from "../../lib/svga";
import { Avatar } from "../ui";
import { Icon } from "../Icon";
import { SvgaView } from "./SvgaView";

type Loc = { ar: string; en: string; fr: string };
export type GiftInfo = {
  id: string; slug: string; name: Loc; iconUrl: string; animationUrl?: string | null; animFormat?: string;
  soundUrl?: string | null; fullscreen?: boolean; durationMs?: number | null; rarity?: string; priceCoins?: number; source?: string;
};
type Who = { id: string; displayName: string; username?: string; avatarUrl?: string | null } | null | undefined;
export type GiftEvent = { id: string; gift: GiftInfo; quantity: number; coins?: number; sender?: Who; receiver?: Who; receiverId?: string };
/** واجهة قديمة (أيقونة + عنوان) ما زالت مدعومة */
export type GiftFx = { icon?: string; emoji?: string; title?: string };

type Banner = { key: string; ev: GiftEvent; count: number; until: number };
type Stage = { k: number; ev: GiftEvent } | { k: number; legacy: GiftFx };

type Ctx = { gift: (fx: GiftFx) => void; play: (ev: GiftEvent) => void };
const FxCtx = createContext<Ctx>({ gift: () => {}, play: () => {} });
export const useFx = () => useContext(FxCtx);

const MAX_QUEUE = 6;
const BANNER_MS = 5200;
const RARE = new Set(["epic", "legendary", "mythic"]);

export function GiftStageProvider({ children, Splash }: { children: ReactNode; Splash: (p: { fx: GiftFx; onDone: () => void }) => ReactNode }) {
  const { user } = useAuth();
  const { reduced } = useMotion();
  const reducedRef = useRef(reduced);
  reducedRef.current = reduced;
  const [queue, setQueue] = useState<Stage[]>([]);
  const [banners, setBanners] = useState<Banner[]>([]);
  const seen = useRef(new Set<string>());
  const n = useRef(0);

  const play = useCallback((ev: GiftEvent) => {
    if (!ev?.id || !ev.gift) return;
    if (seen.current.has(ev.id)) return;
    seen.current.add(ev.id);
    if (seen.current.size > 300) seen.current = new Set([...seen.current].slice(-150));
    const now = Date.now();
    const comboKey = `${ev.sender?.id ?? "?"}:${ev.gift.id}:${ev.receiverId ?? ev.receiver?.id ?? ""}`;
    setBanners((bs) => {
      const live = bs.filter((b) => b.until > now);
      const same = live.find((b) => b.key === comboKey);
      if (same) return live.map((b) => (b === same ? { ...b, ev, count: b.count + ev.quantity, until: now + BANNER_MS } : b));
      return [...live, { key: comboKey, ev, count: ev.quantity, until: now + BANNER_MS }].slice(-3);
    });
    const fmt = ev.gift.animFormat;
    const anim = (fmt === "svga" || fmt === "webp") && !!ev.gift.animationUrl && !reducedRef.current;
    if (anim) {
      if (fmt === "svga") preloadSvga(ev.gift.animationUrl); else void Image.prefetch(giftAsset(ev.gift.animationUrl) ?? "").catch(() => {});
      setQueue((q) => {
        if (q.length < MAX_QUEUE) return [...q, { k: ++n.current, ev }];
        if (!ev.gift.fullscreen) return q;
        const drop = q.findIndex((s, i) => i > 0 && "ev" in s && !s.ev.gift.fullscreen);
        return drop < 0 ? q : [...q.slice(0, drop), ...q.slice(drop + 1), { k: ++n.current, ev }];
      });
    } else {
      setQueue((q) => (q.length >= MAX_QUEUE ? q : [...q, { k: ++n.current, legacy: { icon: giftAsset(ev.gift.iconUrl) } }]));
    }
  }, []);
  const gift = useCallback((fx: GiftFx) => setQueue((q) => (q.length >= 4 ? q : [...q, { k: ++n.current, legacy: fx }])), []);
  const value = useMemo(() => ({ gift, play }), [gift, play]);

  useEffect(() => {
    if (!banners.length) return;
    const next = Math.min(...banners.map((b) => b.until)) - Date.now();
    const t = setTimeout(() => setBanners((bs) => bs.filter((b) => b.until > Date.now())), Math.max(50, next));
    return () => clearTimeout(t);
  }, [banners]);

  // هدايا تصل للمستخدم خارج الغرف (منشور، ملف شخصي، أو محادثة تعذّر حفظ رسالتها)
  useEffect(() => {
    if (!user) return;
    const so = getSocket();
    if (!so) return;
    const on = (p: GiftEvent) => play(p);
    so.on("gift:received", on);
    return () => { so.off("gift:received", on); };
  }, [user, play]);

  const cur = queue[0];
  const done = useCallback(() => setQueue((q) => q.slice(1)), []);
  return (
    <FxCtx.Provider value={value}>
      {children}
      {cur && ("ev" in cur ? (cur.ev.gift.animFormat === "webp" ? <WebpStage key={cur.k} ev={cur.ev} onDone={done} /> : <SvgaStage key={cur.k} ev={cur.ev} onDone={done} />) : <Splash key={cur.k} fx={cur.legacy} onDone={done} />)}
      {banners.length > 0 && <Banners banners={banners} />}
    </FxCtx.Provider>
  );
}

function Banners({ banners }: { banners: Banner[] }) {
  const ins = useSafeAreaInsets();
  const win = useWindowDimensions();
  // أسفل الشاشة فوق شريط الكتابة، حتى لا تغطي رأس المحادثة أو أزرار الاتصال، وبعرض يناسب الهاتف
  return (
    <View testID="gift-banners" pointerEvents="none" style={{ position: "absolute", bottom: ins.bottom + 140, start: 8, gap: 6, maxWidth: Math.min(360, win.width - 16) }} accessibilityLiveRegion="polite">
      {banners.map((b) => <GiftBanner key={b.key} b={b} />)}
    </View>
  );
}

function GiftBanner({ b }: { b: Banner }) {
  const { t, locale } = useI18n();
  const { reduced } = useMotion();
  const g = b.ev.gift;
  const rare = RARE.has(g.rarity ?? "");
  const coins = (g.priceCoins ?? (b.ev.coins && b.ev.quantity ? b.ev.coins / b.ev.quantity : 0)) * b.count;
  const to = b.ev.receiver?.displayName;
  const name = g.name[locale as keyof Loc] ?? g.name.en;
  const tint = g.rarity === "mythic" ? "#FF5FD2" : g.rarity === "legendary" ? C.gold : g.rarity === "epic" ? C.violet : C.purple;
  return (
    <Animated.View testID="gift-banner" entering={reduced ? undefined : FadeInUp.duration(260)} exiting={reduced ? undefined : FadeOut.duration(220)}
      style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 5, paddingStart: 5, paddingEnd: 12, borderRadius: 999, backgroundColor: "rgba(18,12,30,0.86)", borderWidth: 1, borderColor: hexA(tint, rare ? 0.9 : 0.45) }}>
      <Avatar uri={b.ev.sender?.avatarUrl} name={b.ev.sender?.displayName} size={34} />
      <View style={{ flexShrink: 1 }}>
        <Text numberOfLines={1} style={{ color: "#FFFFFF", fontFamily: FONT.bold, fontSize: 13 }}>{b.ev.sender?.displayName ?? ""}</Text>
        <Text numberOfLines={1} style={{ color: "#E8DCFF", fontFamily: FONT.regular, fontSize: 11 }}>
          {to ? `${t("gifts.to", { name: to })} · ` : ""}{name}{coins > 0 ? ` · ${t("gifts.value", { n: fmtNum(coins, locale) })}` : ""}
        </Text>
      </View>
      <Image source={{ uri: giftAsset(g.iconUrl) }} style={{ width: 40, height: 40 }} contentFit="contain" />
      <Text key={b.count} style={{ color: "#FFE3A0", fontFamily: FONT.bold, fontSize: 18 }}>×{b.count}</Text>
    </Animated.View>
  );
}

function SvgaStage({ ev, onDone }: { ev: GiftEvent; onDone: () => void }) {
  const { t, locale } = useI18n();
  const ins = useSafeAreaInsets();
  const win = useWindowDimensions();
  const [movie, setMovie] = useState<Prepared | null>(null);
  const [failed, setFailed] = useState(false);
  const [mute, setMute] = useState(giftSound.muted);
  const alive = useRef(true);
  const full = !!ev.gift.fullscreen;
  useEffect(() => {
    alive.current = true;
    // مهلة أمان: إن تأخر التحميل كثيراً لا نحجز الطابور
    const guard = setTimeout(() => { if (alive.current) onDone(); }, 15000);
    loadSvga(ev.gift.animationUrl!).then((m) => {
      if (!alive.current) return;
      clearTimeout(guard);
      setMovie(m);
      // حد أقصى لمدة العرض حتى لو تعطل مؤقت الإطارات
      setTimeout(() => { if (alive.current) onDone(); }, (m.frames / m.fps) * 1000 + 4000);
    }).catch(() => { if (!alive.current) return; clearTimeout(guard); setFailed(true); setTimeout(() => alive.current && onDone(), 1800); });
    return () => { alive.current = false; clearTimeout(guard); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const box = full ? { width: win.width, height: win.height - ins.top - ins.bottom } : { width: Math.min(win.width * 0.88, 420), height: Math.min(win.height * 0.55, Math.min(win.width * 0.88, 420) * 1.25) };
  const name = ev.gift.name[locale as keyof Loc] ?? ev.gift.name.en;
  return (
    <View testID="gift-stage" style={[StyleSheet.absoluteFill, { alignItems: "center", justifyContent: "center", backgroundColor: full ? "rgba(6,3,14,0.55)" : "transparent" }]} pointerEvents="box-none" accessibilityLabel={name}>
      {failed ? (
        <Image source={{ uri: giftAsset(ev.gift.iconUrl) }} style={{ width: 140, height: 140 }} contentFit="contain" />
      ) : movie ? (
        <SvgaView movie={movie} box={box} sound={!mute} onEnd={() => setTimeout(() => alive.current && onDone(), 120)} />
      ) : null}
      <View style={{ position: "absolute", top: ins.top + 12, end: 12, flexDirection: "row", gap: 8 }}>
        <Pressable testID="gift-mute" onPress={() => { giftSound.set(!mute); setMute(!mute); }} accessibilityRole="button" accessibilityLabel={mute ? t("gifts.soundOff") : t("gifts.soundOn")} hitSlop={8}
          style={{ width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(18,12,30,0.7)" }}>
          <Icon name={mute ? "volume-off" : "volume"} size={18} color="#FFFFFF" />
        </Pressable>
        <Pressable testID="gift-skip" onPress={() => { alive.current = false; onDone(); }} accessibilityRole="button" hitSlop={8}
          style={{ height: 36, paddingHorizontal: 14, borderRadius: 18, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(18,12,30,0.7)" }}>
          <Text style={{ color: "#FFFFFF", fontFamily: FONT.bold, fontSize: 13 }}>{t("gifts.skip")}</Text>
        </Pressable>
      </View>
    </View>
  );
}

/**
 * مسرح هدايا WebP المتحركة (نفس سلوك الموقع): الهدية بدقة 512 في وسط الشاشة مع هالة ضوئية،
 * وحجمها نسبة من أصغر ضلع للشاشة فيناسب كل جهاز، وتظهر بقفزة ناعمة. الكبيرة تغطي الشاشة باسم المرسل.
 */
function WebpStage({ ev, onDone }: { ev: GiftEvent; onDone: () => void }) {
  const { t, locale } = useI18n();
  const ins = useSafeAreaInsets();
  const win = useWindowDimensions();
  const [ready, setReady] = useState(false);
  const alive = useRef(true);
  const full = !!ev.gift.fullscreen;
  const uri = giftAsset(ev.gift.animationUrl) ?? "";
  const dur = Math.min(Math.max(ev.gift.durationMs ?? 3000, 1800), 8000);
  useEffect(() => {
    alive.current = true;
    const timers: ReturnType<typeof setTimeout>[] = [setTimeout(() => alive.current && onDone(), 12000)];
    Image.prefetch(uri).catch(() => false).then(() => {
      if (!alive.current) return;
      setReady(true);
      timers.push(setTimeout(() => alive.current && onDone(), dur + 250));
    });
    return () => { alive.current = false; timers.forEach(clearTimeout); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // الهدية تملأ عرض الهاتف (بلا إطار ولا مربع)، ولا تتجاوز ثلثي ارتفاع الشاشة
  const avail = win.height - ins.top - ins.bottom;
  const size = full ? Math.min(win.width * 0.98, avail * 0.66, 640) : Math.min(win.width * 0.74, avail * 0.5, 420);
  const gold = ev.gift.rarity === "legendary" || ev.gift.rarity === "mythic";
  const name = ev.gift.name[locale as keyof Loc] ?? ev.gift.name.en;
  if (!ready) return null;
  return (
    <Animated.View testID="gift-stage" entering={FadeIn.duration(200)} exiting={FadeOut.duration(260)} pointerEvents="box-none" accessibilityLabel={name}
      style={[StyleSheet.absoluteFill, { alignItems: "center", justifyContent: "center", paddingBottom: full ? 96 + ins.bottom : 0 }]}>
      {full && <SoftBackdrop tint={gold ? C.gold : C.violet} />}
      <View style={{ width: size, height: size, alignItems: "center", justifyContent: "center" }}>
        <SoftGlow size={size * 1.3} tint={gold ? C.gold : C.violet} strength={full ? 0.42 : 0.3} />
        <Animated.View entering={ZoomIn.springify().damping(11).stiffness(140)}>
          <Image testID="gift-webp" source={{ uri }} style={{ width: size, height: size }} contentFit="contain" autoplay cachePolicy="memory-disk" accessibilityIgnoresInvertColors />
        </Animated.View>
      </View>
      {(full || ev.quantity > 1) && (
        <Animated.View entering={FadeInUp.delay(250).duration(380)} style={{ marginTop: 12, maxWidth: Math.min(win.width - 32, 520), alignItems: "center", paddingVertical: 8, paddingHorizontal: 18, borderRadius: 999, backgroundColor: "rgba(18,12,30,0.78)", borderWidth: 1, borderColor: hexA(C.gold, 0.45) }}>
          {!!ev.sender?.displayName && <Text numberOfLines={1} style={{ color: "#FFFFFF", fontFamily: FONT.bold, fontSize: 14 }}>{ev.sender.displayName}</Text>}
          <Text numberOfLines={1} style={{ color: "#F5D78E", fontFamily: FONT.regular, fontSize: 13 }}>{name}{ev.quantity > 1 ? ` ×${ev.quantity}` : ""}</Text>
        </Animated.View>
      )}
      <Pressable testID="gift-skip" onPress={() => { alive.current = false; onDone(); }} accessibilityRole="button" hitSlop={8}
        style={{ position: "absolute", top: ins.top + 12, end: 12, height: 36, paddingHorizontal: 14, borderRadius: 18, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(18,12,30,0.7)" }}>
        <Text style={{ color: "#FFFFFF", fontFamily: FONT.bold, fontSize: 13 }}>{t("gifts.skip")}</Text>
      </Pressable>
    </Animated.View>
  );
}

/** توهّج ناعم يتلاشى تدريجياً حتى الشفافية: لا حواف ولا دائرة صلبة خلف الهدية */
function SoftGlow({ size, tint, strength }: { size: number; tint: string; strength: number }) {
  return (
    <Svg pointerEvents="none" width={size} height={size} style={{ position: "absolute" }}>
      <Defs>
        <RadialGradient id="gglow" cx="50%" cy="50%" r="50%">
          <Stop offset="0" stopColor={tint} stopOpacity={strength} />
          <Stop offset="0.45" stopColor={tint} stopOpacity={strength * 0.45} />
          <Stop offset="1" stopColor={tint} stopOpacity={0} />
        </RadialGradient>
      </Defs>
      <Rect width="100%" height="100%" fill="url(#gglow)" />
    </Svg>
  );
}

/** خلفية الهدايا الكبيرة تغطي الشاشة كلها بتعتيم متدرّج (أخف في الوسط وأعمق عند الأطراف) فلا يظهر أي مربع */
function SoftBackdrop({ tint }: { tint: string }) {
  return (
    <Svg pointerEvents="none" width="100%" height="100%" style={StyleSheet.absoluteFill} preserveAspectRatio="none">
      <Defs>
        <RadialGradient id="gback" cx="50%" cy="46%" rx="75%" ry="60%" fx="50%" fy="46%">
          <Stop offset="0" stopColor={tint} stopOpacity={0.14} />
          <Stop offset="0.35" stopColor="#0E081C" stopOpacity={0.55} />
          <Stop offset="1" stopColor="#06030E" stopOpacity={0.86} />
        </RadialGradient>
      </Defs>
      <Rect width="100%" height="100%" fill="url(#gback)" />
    </Svg>
  );
}
