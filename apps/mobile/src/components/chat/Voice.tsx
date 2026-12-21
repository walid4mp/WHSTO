/**
 * الرسائل الصوتية في التطبيق (مطابقة لسلوك الموقع apps/web/src/components/chat/Voice.tsx):
 * - VoicePlayer: تشغيل/إيقاف، موجة صوتية قابلة للتقديم، سرعة 1x/1.5x/2x، ويتذكر موضع التوقف.
 * - VoiceRecorder: اضغط مطولاً للتسجيل، اسحب نحو بداية السطر للإلغاء، اسحب للأعلى للقفل،
 *   نقرة قصيرة تقفل التسجيل؛ في وضع القفل: حذف، إيقاف ومعاينة، أو إرسال مباشر. الحد 10 دقائق.
 */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Animated, PanResponder, Platform, Pressable, View, type LayoutChangeEvent } from "react-native";
import * as Haptics from "expo-haptics";
import { createAudioPlayer, RecordingPresets, requestRecordingPermissionsAsync, setAudioModeAsync, useAudioRecorder, type AudioPlayer } from "expo-audio";
import { useI18n } from "../../lib/i18n";
import { store } from "../../lib/storage";
import { C, FONT, R, S } from "../../lib/theme";
import { Icon } from "../Icon";
import { Txt } from "../ui";

export const fmtDur = (ms: number) => { const s = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };

/** يضغط عينات مستوى الصوت (0..1) إلى n عمود (0..100)، مطبَّعة إلى ذروة التسجيل */
export function compressWave(samples: number[], n = 48): number[] {
  if (!samples.length) return Array(n).fill(6);
  const peak = Math.max(...samples);
  const k = peak > 0.015 ? 1 / peak : 1;
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = Math.floor((i * samples.length) / n), b = Math.max(a + 1, Math.floor(((i + 1) * samples.length) / n));
    const seg = samples.slice(a, b);
    out.push(Math.round(Math.min(100, Math.max(4, (Math.max(...seg) || 0) * k * 100))));
  }
  return out;
}

function Wave({ data, progress, onSeek, color, dim, label, height = 30 }: { data: number[]; progress: number; onSeek?: (f: number) => void; color: string; dim: string; label?: string; height?: number }) {
  const w = useRef(1);
  return (
    <Pressable disabled={!onSeek} onLayout={(e: LayoutChangeEvent) => { w.current = e.nativeEvent.layout.width || 1; }}
      onPress={(e) => onSeek?.(Math.min(1, Math.max(0, e.nativeEvent.locationX / w.current)))}
      accessibilityRole={onSeek ? "adjustable" : undefined} accessibilityLabel={label} accessibilityValue={{ min: 0, max: 100, now: Math.round(progress * 100) }}
      onAccessibilityAction={(e) => onSeek?.(Math.min(1, Math.max(0, progress + (e.nativeEvent.actionName === "increment" ? 0.1 : -0.1))))}
      accessibilityActions={onSeek ? [{ name: "increment" }, { name: "decrement" }] : undefined}
      // الموجة تُرسم دائماً من اليسار لليمين حتى يطابق موضع اللمس موضع التشغيل
      style={{ flex: 1, minWidth: 0, height, flexDirection: "row", alignItems: "center", gap: 2, direction: "ltr" }}>
      {data.map((v, i) => <View key={i} style={{ flex: 1, height: `${Math.max(10, v)}%`, borderRadius: 2, backgroundColor: i / data.length < progress ? color : dim }} />)}
    </Pressable>
  );
}

const SPEEDS = [1, 1.5, 2] as const;
type Speed = (typeof SPEEDS)[number];
let speedPref: Speed = 1;
store.get("whsto.vspeed").then((v) => { const n = Number(v); if ((SPEEDS as readonly number[]).includes(n)) speedPref = n as Speed; }).catch(() => {});
/** رسالة صوتية واحدة تعمل في كل مرة: تشغيل أخرى يوقف الحالية */
let current: { id: string; pause: () => void } | null = null;
const posKey = (id: string) => `whsto.vpos.${id}`;

export function VoicePlayer({ id, src, waveform, durationMs, mine }: { id: string; src: string; waveform?: number[]; durationMs?: number | null; mine?: boolean }) {
  const { t } = useI18n();
  const p = useRef<AudioPlayer | null>(null);
  const [playing, setPlaying] = useState(false);
  const [pos, setPos] = useState(0);
  const posRef = useRef(0);
  const [dur, setDur] = useState((durationMs ?? 0) / 1000);
  const [speed, setSpeed] = useState<Speed>(speedPref);
  useEffect(() => {
    let live = true;
    store.get(posKey(id)).then((v) => { const n = Number(v); if (live && n > 0) { posRef.current = n; setPos(n); } }).catch(() => {});
    return () => {
      live = false;
      if (posRef.current > 1) store.set(posKey(id), String(posRef.current)).catch(() => {});
      if (current?.id === id) current = null;
      try { p.current?.remove(); } catch { /* */ }
      p.current = null;
    };
  }, [id]);
  const player = () => {
    if (p.current) return p.current;
    const x = createAudioPlayer({ uri: src }, { updateInterval: 200 });
    x.setPlaybackRate(speed);
    x.addListener("playbackStatusUpdate", (s) => {
      if (s.duration > 0) setDur(s.duration);
      setPlaying(s.playing);
      if (s.didJustFinish) {
        posRef.current = 0; setPos(0); setPlaying(false);
        store.del(posKey(id)).catch(() => {});
        x.seekTo(0).catch(() => {});
        x.pause();
      } else if (s.currentTime > 0) { posRef.current = s.currentTime; setPos(s.currentTime); }
    });
    p.current = x;
    return x;
  };
  const pause = () => {
    p.current?.pause();
    setPlaying(false);
    if (posRef.current > 1) store.set(posKey(id), String(posRef.current)).catch(() => {});
  };
  const toggle = async () => {
    const x = player();
    if (playing) { pause(); return; }
    if (current && current.id !== id) current.pause();
    current = { id, pause };
    await setAudioModeAsync({ playsInSilentMode: true, allowsRecording: false }).catch(() => {});
    const at = posRef.current;
    if (at > 0 && Math.abs(x.currentTime - at) > 0.3 && (!dur || at < dur - 0.3)) await x.seekTo(at).catch(() => {});
    x.play();
    setPlaying(true);
  };
  const seek = (f: number) => {
    const d = dur || p.current?.duration || 0;
    if (!d) return;
    const s = f * d;
    posRef.current = s; setPos(s);
    if (p.current) p.current.seekTo(s).catch(() => {});
  };
  const cycle = () => {
    const n = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length];
    setSpeed(n); speedPref = n;
    store.set("whsto.vspeed", String(n)).catch(() => {});
    p.current?.setPlaybackRate(n);
  };
  const progress = dur ? Math.min(1, pos / dur) : 0;
  const fg = mine ? "#fff" : C.violet, dim = mine ? "rgba(255,255,255,0.38)" : C.border;
  return (
    <View testID="voice-msg" style={{ flexDirection: "row", alignItems: "center", gap: S(1), width: 240, maxWidth: "100%" }}>
      <Pressable testID="voice-play" onPress={toggle} accessibilityRole="button" accessibilityLabel={playing ? t("chat.pause") : t("chat.play")} hitSlop={8}
        style={{ width: 38, height: 38, borderRadius: 19, alignItems: "center", justifyContent: "center", backgroundColor: mine ? "rgba(255,255,255,0.22)" : C.purple }}>
        <Icon name={playing ? "pause" : "play"} size={18} color="#fff" fill />
      </Pressable>
      <Wave data={waveform?.length ? waveform : Array(40).fill(30)} progress={progress} onSeek={seek} color={fg} dim={dim} label={t("chat.voice")} />
      <View style={{ alignItems: "center", gap: 2 }}>
        <Txt testID="voice-time" variant="faint" style={{ color: mine ? "#E8E0FF" : C.muted, fontVariant: ["tabular-nums"] }}>{fmtDur((playing || pos > 0 ? pos : dur) * 1000)}</Txt>
        <Pressable testID="voice-speed" onPress={cycle} accessibilityRole="button" accessibilityLabel={t("chat.speed")} hitSlop={6}
          style={{ paddingHorizontal: 6, borderRadius: R.pill, backgroundColor: mine ? "rgba(255,255,255,0.2)" : C.surface }}>
          <Txt variant="faint" style={{ color: mine ? "#fff" : C.text, fontFamily: FONT.bold }}>{speed}x</Txt>
        </Pressable>
      </View>
    </View>
  );
}

export type VoiceResult = { uri: string; name: string; type: string; durationMs: number; waveform: number[] };
const MAX_MS = 10 * 60_000;
const OPTS = { ...RecordingPresets.HIGH_QUALITY, numberOfChannels: 1, bitRate: 64000, isMeteringEnabled: true, web: { mimeType: "audio/webm", bitsPerSecond: 64000 } };
type Mode = "idle" | "hold" | "locked" | "preview";

/** مستوى الصوت من metering (ديسيبل سالب حتى 0) إلى 0..1 */
const level = (db?: number) => (db == null || !Number.isFinite(db) ? 0 : Math.min(1, Math.max(0, Math.pow(10, db / 20))));

export function VoiceRecorder({ onSend, onError, disabled, onActive }: { onSend: (r: VoiceResult) => void; onError: (msg: string) => void; disabled?: boolean; onActive?: (on: boolean) => void }) {
  const { t, rtl } = useI18n();
  const rec = useAudioRecorder(OPTS);
  const [mode, setMode] = useState<Mode>("idle");
  const modeRef = useRef<Mode>("idle");
  const [elapsed, setElapsed] = useState(0);
  const [live, setLive] = useState<number[]>([]);
  const [drag, setDrag] = useState({ x: 0, y: 0 });
  const samples = useRef<number[]>([]);
  const t0 = useRef(0);
  const pressAt = useRef(0);
  const tick = useRef<ReturnType<typeof setInterval> | null>(null);
  const starting = useRef<Promise<boolean> | null>(null);
  const result = useRef<VoiceResult | null>(null);
  const preview = useRef<AudioPlayer | null>(null);
  const [pvPlaying, setPvPlaying] = useState(false);
  const [pvPos, setPvPos] = useState(0);
  const pulse = useRef(new Animated.Value(0)).current;
  const activeCb = useRef(onActive);
  useLayoutEffect(() => { activeCb.current = onActive; });
  const set = (m: Mode) => { modeRef.current = m; setMode(m); activeCb.current?.(m !== "idle"); };

  useEffect(() => () => { if (tick.current) clearInterval(tick.current); try { preview.current?.remove(); } catch { /* */ } if (modeRef.current === "hold" || modeRef.current === "locked") rec.stop().catch(() => {}); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (mode !== "hold" && mode !== "locked") return;
    const a = Animated.loop(Animated.sequence([Animated.timing(pulse, { toValue: 1, duration: 600, useNativeDriver: Platform.OS !== "web" }), Animated.timing(pulse, { toValue: 0, duration: 600, useNativeDriver: Platform.OS !== "web" })]));
    a.start();
    return () => a.stop();
  }, [mode, pulse]);

  const begin = async (): Promise<boolean> => {
    try {
      const perm = await requestRecordingPermissionsAsync();
      if (!perm.granted) { onError(t("chat.micDenied")); return false; }
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      await rec.prepareToRecordAsync();
      rec.record();
      samples.current = []; t0.current = Date.now(); setElapsed(0); setLive([]);
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
      tick.current = setInterval(() => {
        const st = rec.getStatus();
        const v = level(st.metering);
        samples.current.push(v);
        setLive((l) => [...l.slice(-31), v]);
        const ms = Date.now() - t0.current;
        setElapsed(ms);
        if (ms >= MAX_MS) void finish("preview");
      }, 100);
      return true;
    } catch {
      onError(t("chat.micDenied"));
      return false;
    }
  };
  /** إنهاء التسجيل: cancel يحذفه، send يرسله فوراً، preview يعرضه للاستماع قبل الإرسال */
  const finish = async (how: "cancel" | "send" | "preview") => {
    if (tick.current) { clearInterval(tick.current); tick.current = null; }
    const ok = await (starting.current ?? Promise.resolve(false));
    starting.current = null;
    const ms = Date.now() - t0.current;
    setDrag({ x: 0, y: 0 });
    if (!ok) { set("idle"); return; }
    try { await rec.stop(); } catch { /* */ }
    await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true }).catch(() => {});
    const uri = rec.uri;
    if (how === "cancel" || !uri) { set("idle"); return; }
    if (ms < 700) { onError(t("chat.tooShort")); set("idle"); return; }
    const web = Platform.OS === "web";
    result.current = { uri, name: web ? "voice.webm" : "voice.m4a", type: web ? "audio/webm" : "audio/mp4", durationMs: ms, waveform: compressWave(samples.current) };
    if (how === "send") { onSend(result.current); result.current = null; set("idle"); return; }
    setPvPos(0); setPvPlaying(false);
    set("preview");
  };

  // الإيماءة تُنشأ مرة واحدة، فتستدعي أحدث نسخة من الدوال عبر مرجع (حتى لا تُرسل بخصائص قديمة)
  const rtlRef = useRef(rtl);
  useLayoutEffect(() => { rtlRef.current = rtl; }, [rtl]);
  const fns = useRef({ begin, finish });
  useLayoutEffect(() => { fns.current = { begin, finish }; });
  // الإيماءة على زر الميكروفون: ضغط مطوّل للتسجيل، سحب للإلغاء أو للقفل
  const pan = useRef(PanResponder.create({
    onStartShouldSetPanResponder: () => modeRef.current === "idle",
    onMoveShouldSetPanResponder: () => modeRef.current === "hold",
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: () => { pressAt.current = Date.now(); set("hold"); starting.current = fns.current.begin(); },
    onPanResponderMove: (_e, g) => {
      if (modeRef.current !== "hold") return;
      const back = rtlRef.current ? g.dx : -g.dx; // نحو بداية السطر
      setDrag({ x: g.dx, y: Math.min(0, g.dy) });
      if (back > 110) void fns.current.finish("cancel");
      else if (g.dy < -80) { set("locked"); setDrag({ x: 0, y: 0 }); Haptics.selectionAsync().catch(() => {}); }
    },
    onPanResponderRelease: () => {
      if (modeRef.current !== "hold") return;
      // نقرة قصيرة: يبقى التسجيل مقفلاً بدل إرسال مقطع فارغ
      if (Date.now() - pressAt.current < 300) { set("locked"); setDrag({ x: 0, y: 0 }); return; }
      void fns.current.finish("send");
    },
    onPanResponderTerminate: () => { if (modeRef.current === "hold") void fns.current.finish("cancel"); },
  })).current;

  const pvToggle = () => {
    const r = result.current;
    if (!r) return;
    if (!preview.current) {
      const x = createAudioPlayer({ uri: r.uri }, { updateInterval: 200 });
      x.addListener("playbackStatusUpdate", (s) => {
        setPvPlaying(s.playing);
        if (s.didJustFinish) { setPvPos(0); setPvPlaying(false); x.seekTo(0).catch(() => {}); x.pause(); }
        else setPvPos(s.currentTime * 1000);
      });
      preview.current = x;
    }
    if (pvPlaying) preview.current.pause(); else preview.current.play();
  };
  const closePreview = (send: boolean) => {
    try { preview.current?.remove(); } catch { /* */ }
    preview.current = null;
    if (send && result.current) onSend(result.current);
    result.current = null;
    set("idle");
  };

  if (mode === "preview" && result.current) {
    const r = result.current;
    return (
      <View testID="voice-preview" style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: S(1), minHeight: 44 }}>
        <Pressable testID="voice-discard" onPress={() => closePreview(false)} accessibilityRole="button" accessibilityLabel={t("chat.cancelRec")} hitSlop={6} style={{ padding: 8 }}><Icon name="trash" size={22} color={C.danger} /></Pressable>
        <Pressable onPress={pvToggle} accessibilityRole="button" accessibilityLabel={pvPlaying ? t("chat.pause") : t("chat.play")} style={{ width: 36, height: 36, borderRadius: 18, backgroundColor: C.purple, alignItems: "center", justifyContent: "center" }}>
          <Icon name={pvPlaying ? "pause" : "play"} size={16} color="#fff" fill />
        </Pressable>
        <Wave data={r.waveform} progress={r.durationMs ? pvPos / r.durationMs : 0} color={C.violet} dim={C.border} />
        <Txt variant="faint">{fmtDur(pvPlaying || pvPos > 0 ? pvPos : r.durationMs)}</Txt>
        <Pressable testID="voice-send" onPress={() => closePreview(true)} accessibilityRole="button" accessibilityLabel={t("chat.sendVoice")} style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: C.purple, alignItems: "center", justifyContent: "center" }}>
          <Icon name="send" size={20} color="#fff" flip={rtl} />
        </Pressable>
      </View>
    );
  }
  const recording = mode === "hold" || mode === "locked";
  const dot = <Animated.View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: C.danger, opacity: pulse.interpolate({ inputRange: [0, 1], outputRange: [1, 0.3] }) }} />;
  return (
    <View style={recording ? { flex: 1, flexDirection: "row", alignItems: "center", gap: S(1), minHeight: 44 } : undefined}>
      {recording && (
        <View testID="voice-recording" style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: S(1), minWidth: 0 }} accessibilityLiveRegion="polite" accessibilityLabel={mode === "locked" ? t("chat.locked") : t("chat.recording")}>
          {mode === "locked" && <Pressable testID="voice-cancel" onPress={() => void finish("cancel")} accessibilityRole="button" accessibilityLabel={t("chat.cancelRec")} hitSlop={6} style={{ padding: 6 }}><Icon name="trash" size={22} color={C.danger} /></Pressable>}
          {dot}
          <Txt testID="voice-elapsed" variant="bold" style={{ fontVariant: ["tabular-nums"] }}>{fmtDur(elapsed)}</Txt>
          {mode === "locked"
            ? <View style={{ flex: 1, height: 26, flexDirection: "row", alignItems: "center", gap: 2, direction: "ltr" }}>{live.map((v, i) => <View key={i} style={{ flex: 1, height: `${Math.max(12, Math.min(100, v * 160))}%`, borderRadius: 2, backgroundColor: C.violet }} />)}</View>
            : <Txt variant="muted" numberOfLines={1} style={{ flex: 1, opacity: Math.max(0.3, 1 - Math.abs(drag.x) / 140) }}>{rtl ? "› " : "‹ "}{t("chat.slideCancel")}</Txt>}
          {mode === "locked" && <Pressable testID="voice-stop" onPress={() => void finish("preview")} accessibilityRole="button" accessibilityLabel={t("chat.stopRec")} hitSlop={6} style={{ padding: 6 }}><View style={{ width: 16, height: 16, borderRadius: 3, backgroundColor: C.danger }} /></Pressable>}
        </View>
      )}
      {mode === "hold" && (
        <View pointerEvents="none" style={{ position: "absolute", end: 2, bottom: 56, alignItems: "center", gap: 4, padding: 8, borderRadius: R.pill, backgroundColor: C.surface2, borderWidth: 1, borderColor: C.border }}>
          <Icon name="lock" size={18} color={drag.y < -40 ? C.violet : C.muted} /><Txt variant="faint">▲</Txt>
        </View>
      )}
      {mode === "locked"
        ? <Pressable testID="voice-send-now" onPress={() => void finish("send")} accessibilityRole="button" accessibilityLabel={t("chat.sendVoice")} style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: C.purple, alignItems: "center", justifyContent: "center" }}>
            <Icon name="send" size={20} color="#fff" flip={rtl} />
          </Pressable>
        : <View {...(disabled ? {} : pan.panHandlers)} testID="voice-mic" accessible accessibilityRole="button" accessibilityLabel={t("chat.recordVoice")} accessibilityHint={t("chat.hold")}
            accessibilityState={{ disabled: !!disabled }}
            onAccessibilityTap={() => { if (!disabled && modeRef.current === "idle") { set("locked"); starting.current = begin(); } }}
            style={{ width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center", opacity: disabled ? 0.4 : 1, backgroundColor: mode === "hold" ? C.danger : "transparent", transform: [{ translateX: mode === "hold" ? drag.x * 0.4 : 0 }, { translateY: drag.y * 0.4 }, { scale: mode === "hold" ? 1.25 : 1 }] }}>
            <Icon name="mic" size={24} color={mode === "hold" ? "#fff" : C.text} />
          </View>}
    </View>
  );
}
