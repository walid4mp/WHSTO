import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Animated, AppState, Easing, Modal, Pressable, Text, View } from "react-native";
import { router, usePathname } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { activateKeepAwakeAsync, deactivateKeepAwake } from "expo-keep-awake";
import { api, ApiError } from "../lib/api";
import { useAuth } from "../lib/auth";
import { errorText } from "../lib/errors";
import { useI18n } from "../lib/i18n";
import { getSocket, holdSocket } from "../lib/realtime";
import { setSpeakerOutput } from "../lib/rtc";
import { useRtc } from "../lib/useRtc";
import { loadTonePrefs, playCallTone, playMessageTone, playNotificationTone, startRingback, startRingtone } from "../lib/tones";
import { C, FONT, S, glow } from "../lib/theme";
import { Avatar, Txt, useToast } from "./ui";
import { Icon } from "./Icon";
import { useHoldPlayback } from "../lib/playback";

export type CallCard = { id: string; username: string; displayName: string; avatarUrl: string | null; verifiedType?: string | null };
export type CallParty = CallCard & { state: string; screenSharing: boolean; joinedAt: string | null; ringingAt?: string | null };
/** تأكيد للخادم أن الدعوة وصلت إلى هذا الجهاز وأنه يرن الآن (فيرى المتصل «يرن الآن…») */
const ackRinging = (callId: string) => { void api(`/calls/${callId}/ringing`, { body: {} }).catch(() => {}); };
export type CallMedia = "voice" | "video";
export type CallInfo = { id: string; conversationId: string; initiatorId: string; media: CallMedia; status: string; startedAt: string | null; endedAt: string | null; createdAt: string };
type Ringing = { callId: string; media: CallMedia; caller: CallCard; group?: boolean };
type Active = { id: string; media: CallMedia; rtc: { url: string; token: string }; outgoing: boolean };

type Ctx = {
  active: Active | null;
  call: CallInfo | null;
  parties: CallParty[];
  rtc: ReturnType<typeof useRtc>;
  speaker: boolean;
  /** replace: من شاشة مكالمة منتهية (معاودة الاتصال) تحلّ المكالمة الجديدة محلها */
  start: (conversationId: string, media: CallMedia, opts?: { replace?: boolean }) => Promise<void>;
  /** ردّ على مكالمة أو انضمام إلى مكالمة جارية؛ true عند النجاح */
  join: (callId: string) => Promise<boolean>;
  decline: (callId: string) => Promise<void>;
  hangUp: () => Promise<void>;
  /** رمز جديد وإعادة الاتصال بـ LiveKit بعد فشل الاتصال */
  retry: () => Promise<void>;
  setSpeaker: (on: boolean) => void;
};
const CallCtx = createContext<Ctx | null>(null);
export function useCalls() {
  const c = useContext(CallCtx);
  if (!c) throw new Error("CallProvider missing");
  return c;
}

/** مدة المكالمة منذ أول ردّ بصيغة د:ث، تُحدَّث كل ثانية */
export function useCallDuration(startedAt: string | null | undefined) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!startedAt) return;
    const iv = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(iv);
  }, [startedAt]);
  if (!startedAt) return null;
  const sec = Math.max(0, Math.floor((now - new Date(startedAt).getTime()) / 1000));
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  const mm = String(m).padStart(h ? 2 : 1, "0"), ss = String(s).padStart(2, "0");
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

/** زر دائري لعناصر التحكم في المكالمة، مع تسمية تحته */
export function RoundBtn({ icon, label, onPress, bg = "rgba(255,255,255,0.16)", fg = "#fff", size = 60, disabled, selected }: { icon: string; label: string; onPress: () => void; bg?: string; fg?: string; size?: number; disabled?: boolean; selected?: boolean }) {
  return (
    <View style={{ alignItems: "center", gap: 6, width: size + 18 }}>
      <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled: !!disabled, selected }} disabled={disabled} onPress={onPress} hitSlop={6}
        style={({ pressed }) => ({ width: size, height: size, borderRadius: size / 2, backgroundColor: bg, alignItems: "center", justifyContent: "center", opacity: disabled ? 0.4 : 1, transform: [{ scale: pressed ? 0.93 : 1 }] })}>
        <Icon name={icon} size={Math.round(size * 0.42)} color={fg} />
      </Pressable>
      <Text numberOfLines={1} style={{ color: "#fff", opacity: 0.85, fontSize: 12, fontFamily: FONT.medium }}>{label}</Text>
    </View>
  );
}

/** نبض حول صورة المتصل أثناء الرنين */
export function Pulse({ children, size }: { children: ReactNode; size: number }) {
  const [v] = useState(() => new Animated.Value(0));
  useEffect(() => {
    const loop = Animated.loop(Animated.timing(v, { toValue: 1, duration: 1600, easing: Easing.out(Easing.quad), useNativeDriver: true }));
    loop.start();
    return () => loop.stop();
  }, [v]);
  const ring = { position: "absolute" as const, width: size, height: size, borderRadius: size / 2, borderWidth: 2, borderColor: C.success };
  return (
    <View style={{ width: size * 1.5, height: size * 1.5, alignItems: "center", justifyContent: "center" }}>
      <Animated.View style={[ring, { opacity: v.interpolate({ inputRange: [0, 1], outputRange: [0.7, 0] }), transform: [{ scale: v.interpolate({ inputRange: [0, 1], outputRange: [1, 1.45] }) }] }]} />
      {children}
    </View>
  );
}

/**
 * المكالمات على مستوى التطبيق: شاشة رنين للمكالمات الواردة (ردّ/رفض مع اهتزاز)، واتصال LiveKit يبقى قائماً
 * أثناء التنقل بين الشاشات مع شريط "العودة إلى المكالمة". الإشارات عبر Socket.IO كما في الويب.
 */
export function CallProvider({ enabled, children }: { enabled: boolean; children: ReactNode }) {
  const { user } = useAuth();
  const { t } = useI18n();
  const toast = useToast();
  const pathname = usePathname();
  const ins = useSafeAreaInsets();
  const [ringing, setRinging] = useState<Ringing | null>(null);
  const [active, setActive] = useState<Active | null>(null);
  useHoldPlayback("call", !!ringing || !!active);
  const [call, setCall] = useState<CallInfo | null>(null);
  const [parties, setParties] = useState<CallParty[]>([]);
  const [speaker, setSpeakerState] = useState(false);
  const activeRef = useRef<Active | null>(null);
  // أثناء مكالمة (حتى مصغّرة) يبقى الاتصال الفوري قائماً في الخلفية
  const inCall = !!active;
  useEffect(() => (inCall ? holdSocket() : undefined), [inCall]);
  const partiesRef = useRef<CallParty[]>([]);
  const sharedRef = useRef(false);
  const rtc = useRtc(active?.rtc ?? null, { mic: true, camera: active?.media === "video", speaker: active?.media === "video" });
  const myId = user?.id;

  const loadCall = useCallback(async (id: string) => {
    try {
      const r = await api<{ call: CallInfo; participants: CallParty[] }>(`/calls/${id}`);
      if (activeRef.current?.id !== id) return;
      partiesRef.current = r.participants;
      setCall(r.call); setParties(r.participants);
    } catch { /* تُحدَّث مع الحدث التالي */ }
  }, []);
  const begin = useCallback((a: Active, info: CallInfo) => {
    activeRef.current = a; sharedRef.current = false;
    setActive(a); setCall(info); setParties([]); setSpeakerState(a.media === "video");
    loadCall(a.id);
  }, [loadCall]);
  const clear = useCallback(() => {
    activeRef.current = null; partiesRef.current = [];
    setActive(null); setCall(null); setParties([]);
  }, []);

  // عند فتح التطبيق أو عودته من الخلفية: مكالمة ما زالت ترنّ لي (مثلاً بعد إشعار لم يُفتح)
  const checkRinging = useCallback(async () => {
    try {
      const r = await api<{ items: (CallInfo & { myState: string; direction: string; initiator: CallCard })[] }>("/calls/active");
      const inc = r.items.find((c) => c.status === "ringing" && c.myState === "invited" && c.direction === "incoming" && c.id !== activeRef.current?.id);
      setRinging(inc ? { callId: inc.id, media: inc.media, caller: inc.initiator } : null);
      if (inc) ackRinging(inc.id);
    } catch { /* الشبكة غير متاحة الآن */ }
  }, []);
  useEffect(() => {
    if (!enabled) return;
    checkRinging();
    const sub = AppState.addEventListener("change", (s) => { if (s === "active") checkRinging(); });
    return () => sub.remove();
  }, [enabled, checkRinging]);

  useEffect(() => {
    const so = enabled ? getSocket() : null;
    if (!so) return;
    const mine = (id: string) => activeRef.current?.id === id;
    const nameOf = (uid: string) => partiesRef.current.find((p) => p.id === uid)?.displayName;
    const onIncoming = (p: Ringing) => { if (mine(p.callId)) return; setRinging(p); ackRinging(p.callId); };
    const onEnded = (p: { callId: string; status: string; reason?: string }) => {
      setRinging((r) => (r?.callId === p.callId ? null : r));
      if (!mine(p.callId)) return;
      clear();
      playCallTone(p.status === "declined" || p.status === "missed" ? "busy" : "end");
      toast(t(p.status === "declined" ? "calls.declined" : p.reason === "unreachable" ? "calls.unreachable" : p.status === "missed" ? "calls.missed" : "calls.ended"));
    };
    const onJoined = (p: { callId: string; userId: string }) => {
      if (!mine(p.callId)) return;
      const n = nameOf(p.userId);
      if (n && p.userId !== myId) toast(t("calls.joined", { name: n }));
      loadCall(p.callId);
    };
    const onLeft = (p: { callId: string; userId: string }) => {
      if (!mine(p.callId)) return;
      const n = nameOf(p.userId);
      if (n && p.userId !== myId) toast(t("calls.left", { name: n }));
      loadCall(p.callId);
    };
    const onScreen = (p: { callId: string; userId: string; sharing: boolean }) => {
      if (!mine(p.callId)) return;
      const n = nameOf(p.userId);
      if (n && p.sharing && p.userId !== myId) toast(t("calls.sharing", { name: n }));
      loadCall(p.callId);
    };
    const onChange = (p: { callId: string }) => { if (mine(p.callId)) loadCall(p.callId); };
    // تنبيه رسالة واردة والتطبيق مفتوح: نغمة المحادثة أو النغمة العامة، ولا شيء في محادثة مكتومة
    const onMsg = (m: { sender?: { id: string }; alert?: { muted?: boolean; tone?: string | null } }) => {
      if (!m.alert || m.alert.muted || m.sender?.id === myId || AppState.currentState !== "active") return;
      playMessageTone(m.alert.tone as never);
    };
    // بقية الإشعارات (إعجاب، تعليق، متابعة...) بنغمتها المستقلة والتطبيق مفتوح؛ الرسائل والمكالمات لها نغماتها
    const onNotif = (n?: { type?: string }) => {
      if (!n?.type || n.type === "message" || n.type.startsWith("call") || AppState.currentState !== "active") return;
      playNotificationTone();
    };
    so.on("message:new", onMsg); so.on("notification", onNotif);
    so.on("call:incoming", onIncoming); so.on("call:ended", onEnded); so.on("call:joined", onJoined);
    so.on("call:left", onLeft); so.on("call:declined", onChange); so.on("call:screen-share", onScreen); so.on("call:ringing", onChange);
    return () => {
      so.off("message:new", onMsg); so.off("notification", onNotif);
      so.off("call:incoming", onIncoming); so.off("call:ended", onEnded); so.off("call:joined", onJoined);
      so.off("call:left", onLeft); so.off("call:declined", onChange); so.off("call:screen-share", onScreen); so.off("call:ringing", onChange);
    };
  }, [enabled, myId, loadCall, clear, t, toast]);

  // رنين المكالمة الواردة بالنغمة المختارة في الإعدادات (مع الاهتزاز إن كان مفعلاً) حتى الرد أو الرفض.
  // والتطبيق مغلق: يرن إشعار الهاتف نفسه.
  useEffect(() => { if (enabled) loadTonePrefs(); }, [enabled]);
  const ringingId = ringing?.callId;
  useEffect(() => {
    if (!ringingId) return;
    let h: { stop: () => void } | null = null, dead = false;
    loadTonePrefs().finally(() => { if (!dead) h = startRingtone(); });
    return () => { dead = true; h?.stop(); };
  }, [ringingId]);
  // نغمة انتظار للمتصل حتى يرد الطرف الآخر، ثم نغمة الاتصال
  const waitingOut = !!active?.outgoing && call?.status === "ringing" && !parties.some((p) => p.id !== myId && p.state === "joined");
  // نغمة الانتظار تبدأ حين يؤكد جهاز الطرف الآخر أنه يرن فعلاً (قبلها «جارٍ الاتصال…» بصمت)
  const rangOut = waitingOut && parties.some((p) => p.id !== myId && !!p.ringingAt);
  const wasWaiting = useRef(false);
  useEffect(() => {
    if (!waitingOut) { if (wasWaiting.current && activeRef.current) playCallTone("connect"); wasWaiting.current = false; return; }
    wasWaiting.current = true;
    if (!rangOut) return;
    const h = startRingback();
    return () => h.stop();
  }, [waitingOut, rangOut]);
  // الشاشة لا تنطفئ أثناء المكالمة
  useEffect(() => {
    if (!active) return;
    activateKeepAwakeAsync("whsto-call").catch(() => {});
    return () => { deactivateKeepAwake("whsto-call").catch(() => {}); };
  }, [active]);
  // مشاركة الشاشة تُعلَن للأطراف حتى إن أوقفها النظام من إشعاره
  useEffect(() => {
    const a = activeRef.current;
    if (!a || sharedRef.current === rtc.screenOn) return;
    sharedRef.current = rtc.screenOn;
    api(`/calls/${a.id}/screen-share`, { body: { sharing: rtc.screenOn } }).catch(() => {});
  }, [rtc.screenOn]);

  const hangUp = useCallback(async () => {
    const a = activeRef.current;
    if (!a) return;
    clear();
    playCallTone("end");
    await api(`/calls/${a.id}/leave`, { body: {} }).catch(() => {});
  }, [clear]);
  const join = useCallback(async (callId: string) => {
    setRinging((r) => (r?.callId === callId ? null : r));
    if (activeRef.current?.id === callId) return true;
    if (activeRef.current) await hangUp();
    try {
      const r = await api<{ call: CallInfo; rtc: { url: string; token: string } }>(`/calls/${callId}/join`, { body: {} });
      begin({ id: callId, media: r.call.media, rtc: r.rtc, outgoing: r.call.initiatorId === myId }, r.call);
      return true;
    } catch (e) { toast(errorText(e, t)); return false; }
  }, [begin, hangUp, myId, t, toast]);
  const start = useCallback(async (conversationId: string, media: CallMedia, opts: { replace?: boolean } = {}) => {
    const go = (id: string) => (opts.replace ? router.replace(`/call/${id}`) : router.push(`/call/${id}`));
    const cur = activeRef.current;
    if (cur) { toast(t("calls.busy")); go(cur.id); return; }
    try {
      const r = await api<{ call: CallInfo; rtc: { url: string; token: string } }>("/calls", { body: { conversationId, media } });
      begin({ id: r.call.id, media, rtc: r.rtc, outgoing: true }, r.call);
      go(r.call.id);
    } catch (e) {
      // مكالمة جارية في هذه المحادثة (أو يتصل بي الطرف الآخر الآن): ننضم إليها بدل بدء أخرى
      const callId = e instanceof ApiError && e.code === "call_in_progress" ? (e.details as { callId?: string } | undefined)?.callId : undefined;
      if (callId) { if (await join(callId)) go(callId); return; }
      toast(e instanceof ApiError && e.code === "message_request_pending" ? t("calls.requestPending") : errorText(e, t));
    }
  }, [begin, join, t, toast]);
  const decline = useCallback(async (callId: string) => {
    setRinging((r) => (r?.callId === callId ? null : r));
    await api(`/calls/${callId}/decline`, { body: {} }).catch(() => {});
  }, []);
  const retry = useCallback(async () => {
    const a = activeRef.current;
    if (!a) return;
    try {
      const r = await api<{ rtc: { url: string; token: string } }>(`/calls/${a.id}/join`, { body: {} });
      if (activeRef.current?.id !== a.id) return;
      const next = { ...a, rtc: r.rtc };
      activeRef.current = next; setActive(next);
    } catch (e) { toast(errorText(e, t)); }
  }, [t, toast]);
  const setSpeaker = useCallback((on: boolean) => { setSpeakerState(on); setSpeakerOutput(on); }, []);

  const onCallScreen = !!active && pathname === `/call/${active.id}`;
  const ringHere = !!ringing && pathname === `/call/${ringing.callId}`; // شاشة المكالمة تعرض الرد/الرفض بنفسها
  const others = parties.filter((p) => p.id !== myId);
  const duration = useCallDuration(call?.status === "active" ? call.startedAt : null);
  const accept = async (id: string) => { if (await join(id)) router.push(`/call/${id}`); };
  return (
    <CallCtx.Provider value={{ active, call, parties, rtc, speaker, start, join, decline, hangUp, retry, setSpeaker }}>
      {children}
      {active && !onCallScreen && (
        <Pressable onPress={() => router.push(`/call/${active.id}`)} accessibilityRole="button" accessibilityLabel={t("calls.backToCall")}
          style={[{ position: "absolute", bottom: ins.bottom + 76, alignSelf: "center", flexDirection: "row", alignItems: "center", gap: S(1), backgroundColor: C.success, borderRadius: 999, paddingHorizontal: S(2), paddingVertical: S(1), maxWidth: "86%" }, glow(C.success, 12, 0.5)]}>
          <Icon name={active.media === "video" ? "video" : "phone"} size={18} color="#fff" />
          <Text numberOfLines={1} style={{ color: "#fff", fontFamily: FONT.bold, fontSize: 14, flexShrink: 1 }}>{others.map((p) => p.displayName).join("، ") || t("calls.backToCall")}</Text>
          <Text style={{ color: "#fff", fontFamily: FONT.medium, fontSize: 13 }}>{duration ?? t("calls.calling")}</Text>
        </Pressable>
      )}
      {ringing && !ringHere && (
        <Modal visible transparent animationType="fade" statusBarTranslucent onRequestClose={() => decline(ringing.callId)}>
          <View accessibilityViewIsModal style={{ flex: 1, backgroundColor: "rgba(8,6,18,0.96)", alignItems: "center", justifyContent: "space-between", paddingTop: ins.top + S(10), paddingBottom: ins.bottom + S(6), paddingHorizontal: S(3) }}>
            <View style={{ alignItems: "center", gap: S(1) }}>
              <Pulse size={120}><Avatar uri={ringing.caller.avatarUrl} name={ringing.caller.displayName} size={120} /></Pulse>
              <Txt variant="h2" numberOfLines={1} style={{ color: "#fff", textAlign: "center" }}>{ringing.caller.displayName}</Txt>
              <Txt variant="muted" style={{ color: "#D8D2EA", textAlign: "center" }} accessibilityRole="alert">
                {t(ringing.media === "video" ? "calls.incomingVideo" : "calls.incomingVoice")}{ringing.group ? ` · ${t("calls.group")}` : ""}
              </Txt>
            </View>
            <View style={{ flexDirection: "row", justifyContent: "center", gap: S(8) }}>
              <RoundBtn icon="phone-off" label={t("calls.decline")} bg={C.danger} size={68} onPress={() => decline(ringing.callId)} />
              <RoundBtn icon={ringing.media === "video" ? "video" : "phone"} label={t("calls.accept")} bg={C.success} size={68} onPress={() => accept(ringing.callId)} />
            </View>
          </View>
        </Modal>
      )}
    </CallCtx.Provider>
  );
}
