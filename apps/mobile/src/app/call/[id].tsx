import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Pressable, StyleSheet, Text, View, useWindowDimensions, type ViewStyle } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { api } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { useI18n } from "../../lib/i18n";
import { getSocket } from "../../lib/realtime";
import { VideoSurface, screenShareSupported, speakerSwitchSupported } from "../../lib/rtc";
import type { RtcPeer } from "../../lib/useRtc";
import { C, FONT, G, S } from "../../lib/theme";
import { Avatar, Button, ErrorState, Gradient, Loading, Txt, useToast } from "../../components/ui";
import { Icon } from "../../components/Icon";
import { Pulse, RoundBtn, useCallDuration, useCalls, type CallInfo, type CallParty } from "../../components/Calls";

type Details = { call: CallInfo; participants: CallParty[]; me: { state: string } };
const DARK = ["#1B1033", "#0B0814"] as const;
const WHITE = "#FFFFFF";

/** إغلاق شاشة المكالمة مرة واحدة: رجوع إن وُجد سجل تنقّل، وإلا إلى الرسائل (فتح من إشعار والتطبيق مغلق) */
function useClose() {
  const done = useRef(false);
  return useCallback(() => {
    if (done.current) return;
    done.current = true;
    if (router.canGoBack()) router.back(); else router.replace("/messages");
  }, []);
}

/** شاشة المكالمة: الجارية (فيديو/صوت، مشاركة الشاشة، التحكم) أو تفاصيل مكالمة من إشعار (ردّ، انضمام، معاودة الاتصال) */
export default function CallScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { active, hangUp } = useCalls();
  const close = useClose();
  const mine = active?.id === id;
  const wasMine = useRef(false);
  // انتهت المكالمة وأنا أشاهدها: تظهر النتيجة لحظة ثم تُغلق الشاشة
  useEffect(() => {
    if (mine) { wasMine.current = true; return; }
    if (!wasMine.current) return;
    const tm = setTimeout(close, 1800);
    return () => clearTimeout(tm);
  }, [mine, close]);
  if (mine) return <ActiveCall onHangUp={async () => { await hangUp(); close(); }} onMinimize={close} />;
  return <CallDetails id={id} onClose={close} />;
}

function Tile({ peer, person, style, mirror, big }: { peer?: RtcPeer; person?: CallParty; style?: ViewStyle; mirror?: boolean; big?: boolean }) {
  const { t } = useI18n();
  const name = peer?.isLocal ? t("rtc.you") : person?.displayName ?? peer?.name ?? "";
  return (
    <View style={[{ backgroundColor: "#16121F", overflow: "hidden", alignItems: "center", justifyContent: "center" }, style]}>
      {peer?.camera
        ? <VideoSurface track={peer.camera} mirror={mirror} style={StyleSheet.absoluteFill} />
        : <Avatar uri={person?.avatarUrl} name={person?.displayName ?? name} size={big ? 120 : 64} />}
      {!big && (
        <View style={{ position: "absolute", bottom: 6, start: 6, flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: "rgba(0,0,0,0.55)", borderRadius: 999, paddingHorizontal: 8, paddingVertical: 3, maxWidth: "90%" }}>
          {peer && !peer.micOn && <Icon name="mic-off" size={12} color={WHITE} />}
          <Text numberOfLines={1} style={{ color: WHITE, fontSize: 12, fontFamily: FONT.medium }}>{name}</Text>
        </View>
      )}
      {peer?.speaking && <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderWidth: 3, borderColor: C.success, borderRadius: (style?.borderRadius as number | undefined) ?? 0 }]} />}
    </View>
  );
}

function ActiveCall({ onHangUp, onMinimize }: { onHangUp: () => void; onMinimize: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const { user } = useAuth();
  const ins = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const { active, call, parties, rtc, speaker, setSpeaker, retry } = useCalls();
  const people = useMemo(() => new Map(parties.map((p) => [p.id, p])), [parties]);
  const others = parties.filter((p) => p.id !== user?.id);
  const waiting = !!active?.outgoing && call?.status === "ringing" && !others.some((p) => p.state === "joined");
  const duration = useCallDuration(call?.status === "active" ? call.startedAt : null);
  const remote = rtc.peers.filter((p) => !p.isLocal);
  const local = rtc.peers.find((p) => p.isLocal);
  const screenPeer = remote.find((p) => p.screen);
  const video = active?.media === "video" || rtc.camOn || remote.some((p) => p.camera || p.screen);
  const title = others.map((p) => p.displayName).join("، ") || "…";
  const status = rtc.state === "error" ? t("rtc.failed")
    : rtc.state === "reconnecting" ? t("rtc.reconnecting")
    : rtc.state === "connecting" ? t("rtc.connecting")
    : waiting ? (others.some((p) => !!p.ringingAt) ? t("calls.ringingNow") : t("calls.calling"))
    : duration ?? (others.length > 1 ? t("calls.participants", { n: remote.length + 1 }) : t("calls.waiting"));

  const toggleMic = async () => { if (!(await rtc.setMic(!rtc.micOn))) toast(t("rtc.micDenied")); };
  const toggleCam = async () => { if (!(await rtc.setCamera(!rtc.camOn))) toast(t("rtc.camDenied")); };
  const toggleScreen = async () => { if (!(await rtc.setScreen(!rtc.screenOn)) && !rtc.screenOn) toast(t("rtc.screenDenied")); };

  // المنطقة الرئيسية: مشاركة شاشة، أو الطرف الآخر، أو شبكة للمكالمة الجماعية، أو كاميرتي أثناء الرنين
  const mainH = height;
  let main: ReactNode = null;
  if (video) {
    if (screenPeer?.screen) {
      main = <View style={{ flex: 1, backgroundColor: "#000" }}><VideoSurface track={screenPeer.screen} fit="contain" style={StyleSheet.absoluteFill} /></View>;
    } else if (remote.length <= 1) {
      const peer = remote[0] ?? (waiting && local?.camera ? local : undefined);
      main = <Tile peer={peer} person={peer ? people.get(peer.identity) : others[0]} mirror={peer?.isLocal && rtc.facing === "user"} style={{ flex: 1 }} big />;
    } else {
      const cols = 2, rows = Math.ceil(remote.length / cols);
      const tileH = (mainH - ins.top - ins.bottom - 260) / rows;
      main = (
        <View style={{ flex: 1, flexDirection: "row", flexWrap: "wrap", gap: 6, padding: 6, paddingTop: ins.top + 72, alignContent: "flex-start" }}>
          {remote.map((p) => <Tile key={p.identity} peer={p} person={people.get(p.identity)} style={{ width: (width - 18) / cols, height: Math.max(140, tileH), borderRadius: 14 }} />)}
        </View>
      );
    }
  }
  const pip = video && local?.camera && !(waiting && remote.length === 0);
  const speakingOf = (uid: string) => rtc.peers.find((p) => p.identity === uid)?.speaking;

  return (
    <View style={{ flex: 1, backgroundColor: "#000" }}>
      {video ? main : (
        <Gradient colors={DARK} horizontal={false} style={[StyleSheet.absoluteFill, { alignItems: "center", justifyContent: "center", paddingHorizontal: S(3) }]}>
          {others.length <= 1 ? (
            <View style={{ alignItems: "center", gap: S(1) }}>
              {waiting
                ? <Pulse size={128}><Avatar uri={others[0]?.avatarUrl} name={others[0]?.displayName} size={128} /></Pulse>
                : <View style={{ padding: 6, borderRadius: 999, borderWidth: 3, borderColor: others[0] && speakingOf(others[0].id) ? C.success : "transparent" }}><Avatar uri={others[0]?.avatarUrl} name={others[0]?.displayName} size={128} /></View>}
            </View>
          ) : (
            <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: S(2), maxWidth: 360 }}>
              {others.map((p) => (
                <View key={p.id} style={{ alignItems: "center", gap: 6, width: 88, opacity: p.state === "joined" ? 1 : 0.45 }}>
                  <View style={{ padding: 3, borderRadius: 999, borderWidth: 3, borderColor: speakingOf(p.id) ? C.success : "transparent" }}><Avatar uri={p.avatarUrl} name={p.displayName} size={64} /></View>
                  <Text numberOfLines={1} style={{ color: WHITE, fontSize: 12, fontFamily: FONT.medium }}>{p.displayName}</Text>
                </View>
              ))}
            </View>
          )}
        </Gradient>
      )}

      {/* الشريط العلوي: تصغير المكالمة (تبقى قائمة) والأسماء والحالة */}
      <View style={{ position: "absolute", top: 0, start: 0, end: 0, paddingTop: ins.top + S(1), paddingHorizontal: S(1.5), paddingBottom: S(2), backgroundColor: video ? "rgba(0,0,0,0.35)" : "transparent" }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: S(1) }}>
          <Pressable onPress={onMinimize} accessibilityRole="button" accessibilityLabel={t("calls.minimize")} hitSlop={10} style={{ width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(255,255,255,0.14)" }}>
            <View style={{ transform: [{ rotate: "90deg" }] }}><Icon name="chevron" size={22} color={WHITE} /></View>
          </Pressable>
          <View style={{ flex: 1, alignItems: "center" }}>
            <Txt variant="title" numberOfLines={1} style={{ color: WHITE, textAlign: "center" }}>{title}</Txt>
            <Txt variant="muted" numberOfLines={1} accessibilityLiveRegion="polite" style={{ color: rtc.state === "error" ? "#FFB4C2" : "#DCD6EC", textAlign: "center" }}>{status}</Txt>
          </View>
          <View style={{ width: 40 }} />
        </View>
      </View>

      {pip && local?.camera && (
        <View style={{ position: "absolute", top: ins.top + 76, end: S(1.5), width: 104, height: 150, borderRadius: 14, overflow: "hidden", borderWidth: 1, borderColor: "rgba(255,255,255,0.3)", backgroundColor: "#111" }}>
          <VideoSurface track={local.camera} mirror={rtc.facing === "user"} style={StyleSheet.absoluteFill} />
        </View>
      )}

      {/* عناصر التحكم */}
      <View style={{ position: "absolute", bottom: 0, start: 0, end: 0, paddingBottom: ins.bottom + S(3), paddingTop: S(2), gap: S(2), backgroundColor: video ? "rgba(0,0,0,0.4)" : "transparent" }}>
        {rtc.screenOn && (
          <View style={{ alignSelf: "center", flexDirection: "row", alignItems: "center", gap: S(1), backgroundColor: "rgba(52,195,143,0.2)", borderRadius: 999, paddingHorizontal: S(2), paddingVertical: 6 }}>
            <Icon name="screen" size={16} color={WHITE} />
            <Text style={{ color: WHITE, fontFamily: FONT.medium, fontSize: 13 }}>{t("calls.youShare")}</Text>
          </View>
        )}
        {rtc.state === "error" && <View style={{ alignSelf: "center" }}><Button small kind="secondary" title={t("common.retry")} icon="refresh" onPress={retry} /></View>}
        <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: S(0.5), paddingHorizontal: S(1) }}>
          <RoundBtn size={54} icon={rtc.micOn ? "mic" : "mic-off"} label={t("rtc.mic")} selected={!rtc.micOn} bg={rtc.micOn ? undefined : WHITE} fg={rtc.micOn ? WHITE : "#16121F"} onPress={toggleMic} disabled={!rtc.canPublish} />
          <RoundBtn size={54} icon="video" label={t("rtc.camera")} selected={rtc.camOn} bg={rtc.camOn ? WHITE : undefined} fg={rtc.camOn ? "#16121F" : WHITE} onPress={toggleCam} disabled={!rtc.canPublish} />
          {rtc.camOn && <RoundBtn size={54} icon="refresh" label={t("rtc.flip")} onPress={rtc.flipCamera} />}
          {speakerSwitchSupported && <RoundBtn size={54} icon="volume" label={t("rtc.speaker")} selected={speaker} bg={speaker ? WHITE : undefined} fg={speaker ? "#16121F" : WHITE} onPress={() => setSpeaker(!speaker)} />}
          {screenShareSupported && <RoundBtn size={54} icon="screen" label={t(rtc.screenOn ? "rtc.stopScreen" : "rtc.screen")} selected={rtc.screenOn} bg={rtc.screenOn ? WHITE : undefined} fg={rtc.screenOn ? "#16121F" : WHITE} onPress={toggleScreen} disabled={!rtc.canPublish} />}
        </View>
        <View style={{ alignItems: "center" }}>
          <RoundBtn size={70} icon="phone-off" label={t("calls.hangUp")} bg={C.danger} onPress={onHangUp} />
        </View>
      </View>
    </View>
  );
}

const fmt = (sec: number) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;

function CallDetails({ id, onClose }: { id: string; onClose: () => void }) {
  const { t } = useI18n();
  const { user } = useAuth();
  const ins = useSafeAreaInsets();
  const calls = useCalls();
  const [data, setData] = useState<Details | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try { setData(await api<Details>(`/calls/${id}`)); setErr(null); } catch (e) { setErr(e); }
  }, [id]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    const so = getSocket();
    if (!so) return;
    const on = (p: { callId: string }) => { if (p.callId === id) load(); };
    so.on("call:ended", on); so.on("call:joined", on); so.on("call:left", on); so.on("call:declined", on);
    return () => { so.off("call:ended", on); so.off("call:joined", on); so.off("call:left", on); so.off("call:declined", on); };
  }, [id, load]);

  const head = (
    <View style={{ flexDirection: "row", alignItems: "center", paddingTop: ins.top + S(1), paddingHorizontal: S(1.5) }}>
      <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel={t("common.close")} hitSlop={10} style={{ width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(255,255,255,0.14)" }}>
        <Icon name="x" size={20} color={WHITE} />
      </Pressable>
    </View>
  );
  if (!data) {
    return (
      <Gradient colors={DARK} horizontal={false} style={{ flex: 1 }}>
        {head}
        <View style={{ flex: 1, justifyContent: "center" }}>{err ? <ErrorState error={err} onRetry={load} /> : <Loading />}</View>
      </Gradient>
    );
  }
  const { call, participants, me } = data;
  const others = participants.filter((p) => p.id !== user?.id);
  const caller = participants.find((p) => p.id === call.initiatorId);
  const shown = call.initiatorId === user?.id ? others : caller ? [caller] : others;
  const live = call.status === "ringing" || call.status === "active";
  const incoming = call.status === "ringing" && me.state === "invited";
  const act = async (fn: () => Promise<unknown>) => { setBusy(true); try { await fn(); } finally { setBusy(false); } };
  const label = incoming ? t(call.media === "video" ? "calls.incomingVideo" : "calls.incomingVoice")
    : live ? t("calls.inProgress")
    : call.status === "declined" ? t("calls.declined") : call.status === "missed" ? t("calls.missed") : t("calls.ended");
  const dur = call.startedAt && call.endedAt ? Math.round((new Date(call.endedAt).getTime() - new Date(call.startedAt).getTime()) / 1000) : 0;

  return (
    <Gradient colors={DARK} horizontal={false} style={{ flex: 1 }}>
      {head}
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: S(1), paddingHorizontal: S(3) }}>
        {incoming
          ? <Pulse size={120}><Avatar uri={shown[0]?.avatarUrl} name={shown[0]?.displayName} size={120} /></Pulse>
          : <View style={{ flexDirection: "row", gap: S(1) }}>{shown.slice(0, 4).map((p) => <Avatar key={p.id} uri={p.avatarUrl} name={p.displayName} size={shown.length > 1 ? 72 : 120} />)}</View>}
        <Txt variant="h2" numberOfLines={2} style={{ color: WHITE, textAlign: "center" }}>{shown.map((p) => p.displayName).join("، ")}</Txt>
        <Txt variant="muted" accessibilityRole={incoming ? "alert" : undefined} style={{ color: "#DCD6EC", textAlign: "center" }}>
          {label}{others.length > 1 ? ` · ${t("calls.group")}` : ""}{!live && dur > 0 ? ` · ${fmt(dur)}` : ""}
        </Txt>
      </View>
      <View style={{ flexDirection: "row", justifyContent: "center", gap: incoming ? S(8) : S(3), paddingBottom: ins.bottom + S(6) }}>
        {incoming ? <>
          <RoundBtn size={68} icon="phone-off" label={t("calls.decline")} bg={C.danger} disabled={busy} onPress={() => act(async () => { await calls.decline(id); onClose(); })} />
          <RoundBtn size={68} icon={call.media === "video" ? "video" : "phone"} label={t("calls.accept")} bg={C.success} disabled={busy} onPress={() => act(() => calls.join(id))} />
        </> : live ? (
          <RoundBtn size={68} icon={call.media === "video" ? "video" : "phone"} label={t("calls.join")} bg={C.success} disabled={busy} onPress={() => act(() => calls.join(id))} />
        ) : <>
          <RoundBtn size={60} icon="phone" label={t("messages.call")} bg={G.primary[0]} disabled={busy} onPress={() => act(() => calls.start(call.conversationId, "voice", { replace: true }))} />
          <RoundBtn size={60} icon="video" label={t("messages.video")} bg={G.primary[0]} disabled={busy} onPress={() => act(() => calls.start(call.conversationId, "video", { replace: true }))} />
          <RoundBtn size={60} icon="chat" label={t("calls.message")} onPress={() => router.replace(`/chat/${call.conversationId}`)} />
        </>}
      </View>
    </Gradient>
  );
}
