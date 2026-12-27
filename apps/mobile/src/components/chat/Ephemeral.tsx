import { useEffect, useRef, useState } from "react";
import { AppState, Modal, Platform, Pressable, TextInput, View } from "react-native";
import { Image } from "expo-image";
import { useVideoPlayer, VideoView } from "expo-video";
import { useAudioPlayer, useAudioPlayerStatus } from "expo-audio";
import * as ScreenCapture from "expo-screen-capture";
import { LinearGradient } from "expo-linear-gradient";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { api, abs } from "../../lib/api";
import { errorText } from "../../lib/errors";
import { useI18n } from "../../lib/i18n";
import { uuid } from "../../lib/uuid";
import { C, R, S } from "../../lib/theme";
import { Button, IconButton, Row, Sheet, Txt, useToast } from "../ui";
import { Icon } from "../Icon";
import { registerPlayer } from "../../lib/playback";

/** خيارات الرسالة التالية (مطابقة للموقع): الحماية والحذف التلقائي */
export type MsgOpts = { viewLimit: number | null; viewSeconds: number; expireAfterOpenSec: number | null; ttlSec: number | null };
export const NO_OPTS: MsgOpts = { viewLimit: null, viewSeconds: 10, expireAfterOpenSec: null, ttlSec: null };
export const hasOpts = (o: MsgOpts) => o.viewLimit != null || o.expireAfterOpenSec != null || o.ttlSec != null;
export function optsPayload(o: MsgOpts): Record<string, unknown> {
  const prot = o.viewLimit != null || o.expireAfterOpenSec != null;
  return { ...(prot ? { ephemeral: { viewLimit: o.viewLimit, viewSeconds: o.viewSeconds, expireAfterOpenSec: o.expireAfterOpenSec } } : {}), ...(o.ttlSec ? { ttlSec: o.ttlSec } : {}) };
}
const PRESETS: Array<[number, string]> = [[10, "s10"], [30, "s30"], [60, "m1"], [300, "m5"], [3600, "h1"], [86400, "h24"], [7 * 86400, "d7"]];
export function durText(sec: number, t: (k: string, v?: Record<string, string | number>) => string) {
  const p = PRESETS.find(([s]) => s === sec);
  if (p) return t(`smart.${p[1]}`);
  if (sec < 60) return t("smart.sec", { n: sec });
  if (sec < 3600) return `${Math.round(sec / 60)} min`;
  if (sec < 86400) return `${Math.round(sec / 3600)} h`;
  return `${Math.round(sec / 86400)} d`;
}
export function clock(ms: number) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}` : `${m}:${String(r).padStart(2, "0")}`;
}

function Chip({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="radio" accessibilityState={{ checked: on }}
      style={{ paddingHorizontal: S(1.5), height: 36, borderRadius: R.pill, justifyContent: "center", backgroundColor: on ? C.purple : C.surface2, borderWidth: 1, borderColor: on ? C.purple : C.border }}>
      <Txt variant="small" style={{ color: on ? "#fff" : C.text }}>{label}</Txt>
    </Pressable>
  );
}
export function Choice<T>({ label, value, items, onChange, testID }: { label: string; value: T; items: Array<[T, string]>; onChange: (v: T) => void; testID: string }) {
  return (
    <View style={{ gap: S(0.75) }} testID={testID} accessibilityRole="radiogroup" accessibilityLabel={label}>
      <Txt variant="bold">{label}</Txt>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: S(0.75) }}>
        {items.map(([v, l]) => <Chip key={String(v)} label={l} on={v === value} onPress={() => onChange(v)} />)}
      </View>
    </View>
  );
}

export function MessageOptionsSheet({ value, onChange, onClose }: { value: MsgOpts; onChange: (o: MsgOpts) => void; onClose: () => void }) {
  const { t, rtl } = useI18n();
  const [o, setO] = useState(value);
  const viewsItems: Array<[number | null, string]> = [[null, t("smart.off")], [1, t("smart.once")], [2, t("smart.nViews", { n: 2 })], [3, t("smart.nViews", { n: 3 })], [5, t("smart.nViews", { n: 5 })]];
  const after: Array<[number | null, string]> = [[null, t("smart.off")], [30, t("smart.s30")], [60, t("smart.m1")], [300, t("smart.m5")], [3600, t("smart.h1")], [86400, t("smart.h24")]];
  const ttl: Array<[number | null, string]> = [[null, t("smart.off")], ...PRESETS.map(([s, k]) => [s, t(`smart.${k}`)] as [number, string])];
  const prot = o.viewLimit != null || o.expireAfterOpenSec != null;
  const customViews = o.viewLimit != null && !viewsItems.some(([v]) => v === o.viewLimit);
  const customTtl = o.ttlSec != null && !ttl.some(([v]) => v === o.ttlSec);
  const inputStyle = { height: 44, borderRadius: R.md, backgroundColor: C.surface2, color: C.text, paddingHorizontal: S(1.5), textAlign: (rtl ? "right" : "left") as "right" | "left" };
  return (
    <Sheet title={t("smart.options")} onClose={onClose}>
      <View testID="msg-options" style={{ gap: S(1.75) }}>
        <Row gap={0.75}><Icon name="lock" size={16} color={C.muted} /><Txt variant="muted">{t("smart.protect")}</Txt></Row>
        <Choice testID="opt-views" label={t("smart.views")} value={customViews ? -1 : o.viewLimit} items={[...viewsItems, [-1, t("smart.custom")]]} onChange={(v) => setO({ ...o, viewLimit: v === -1 ? 10 : v })} />
        {customViews && <TextInput keyboardType="number-pad" defaultValue={String(o.viewLimit)} accessibilityLabel={t("smart.customViews")} placeholder={t("smart.customViews")} placeholderTextColor={C.faint}
          onChangeText={(x) => { const n = Math.round(Number(x)); if (n >= 1 && n <= 100) setO((p) => ({ ...p, viewLimit: n })); }} style={inputStyle} />}
        <Choice testID="opt-after-open" label={t("smart.afterOpen")} value={o.expireAfterOpenSec} items={after} onChange={(v) => setO({ ...o, expireAfterOpenSec: v })} />
        {prot && <Choice testID="opt-view-time" label={t("smart.viewTime")} value={o.viewSeconds} items={[5, 10, 30, 60].map((n) => [n, t("smart.sec", { n })] as [number, string])} onChange={(v) => setO({ ...o, viewSeconds: v })} />}
        <Choice testID="opt-ttl" label={t("smart.afterSend")} value={customTtl ? -1 : o.ttlSec} items={[...ttl, [-1, t("smart.custom")]]} onChange={(v) => setO({ ...o, ttlSec: v === -1 ? 15 * 60 : v })} />
        {customTtl && <TextInput keyboardType="number-pad" defaultValue={String(Math.round((o.ttlSec ?? 0) / 60))} accessibilityLabel={t("smart.customMin")} placeholder={t("smart.customMin")} placeholderTextColor={C.faint}
          onChangeText={(x) => { const n = Math.round(Number(x)); if (n >= 1 && n <= 10080) setO((p) => ({ ...p, ttlSec: n * 60 })); }} style={inputStyle} />}
        {prot && <Row gap={0.5} style={{ alignItems: "flex-start" }}><Icon name="info" size={14} color={C.faint} /><Txt variant="faint" style={{ flex: 1 }}>{t("smart.screenshotNote")}</Txt></Row>}
        <Row gap={1}>
          {hasOpts(o) && <Button title={t("smart.clear")} kind="secondary" style={{ flex: 1 }} onPress={() => { onChange(NO_OPTS); onClose(); }} testID="opts-clear" />}
          <Button title={t("smart.done")} style={{ flex: 1 }} onPress={() => { onChange(o); onClose(); }} testID="opts-done" />
        </Row>
      </View>
    </Sheet>
  );
}

export function OptsChip({ o, onEdit, onClear }: { o: MsgOpts; onEdit: () => void; onClear: () => void }) {
  const { t } = useI18n();
  if (!hasOpts(o)) return null;
  const parts = [
    o.viewLimit != null ? (o.viewLimit === 1 ? t("smart.once") : t("smart.nViews", { n: o.viewLimit })) : null,
    o.expireAfterOpenSec ? `${t("smart.afterOpen")}: ${durText(o.expireAfterOpenSec, t)}` : null,
    o.ttlSec ? `${t("smart.afterSend")}: ${durText(o.ttlSec, t)}` : null,
  ].filter(Boolean);
  return (
    <Row testID="opts-chip" style={{ paddingHorizontal: S(2), paddingVertical: S(0.75), borderTopWidth: 1, borderTopColor: C.border, backgroundColor: C.surface }}>
      <Pressable onPress={onEdit} accessibilityRole="button" style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: S(0.75) }}>
        <Icon name="lock" size={14} color={C.gold} /><Txt variant="small" numberOfLines={1} style={{ flex: 1 }}>{parts.join(" · ")}</Txt>
      </Pressable>
      <IconButton name="x" size={16} label={t("smart.clear")} onPress={onClear} />
    </Row>
  );
}

export type Eph = { viewLimit: number | null; viewSeconds: number; expireAfterOpenSec: number | null; contentKind: string; durationMs: number | null; myOpens: number; remaining: number | null; openedBy?: Array<{ userId: string; opens: number }> };
export type Opened = { id: string; opens: number; remaining: number | null; viewSeconds: number; expiresAt: string | null; content: { kind: string; body: string | null; media: { kind: string; urls: Record<string, string>; durationMs?: number | null } | null; meta: { voice?: boolean; durationMs?: number } } };

export function EphemeralBubble({ m, onOpened }: { m: { id: string; mine?: boolean; ephemeral: Eph }; onOpened: (r: Opened) => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const e = m.ephemeral;
  const [ask, setAsk] = useState(false);
  const [view, setView] = useState<Opened | null>(null);
  const busy = useRef(false);
  const used = !m.mine && e.remaining === 0;
  const media = e.contentKind === "video" || e.contentKind === "voice" || e.contentKind === "audio";
  const open = async () => {
    if (busy.current) return;
    busy.current = true; setAsk(false);
    try {
      const r = await api<Opened>(`/messages/${m.id}/open`, { body: { key: uuid() } });
      setView(r); onOpened(r);
    } catch (err) { toast(errorText(err, t)); } finally { busy.current = false; }
  };
  const n = (e.openedBy ?? []).length;
  const status = m.mine ? (n ? (n > 1 ? t("smart.openedBy", { n }) : t("smart.opened")) : t("smart.notOpened"))
    : used ? t("smart.consumed") : e.remaining != null ? t("smart.remaining", { n: e.remaining, total: e.viewLimit ?? 0 }) : t("smart.untilExpiry");
  return (
    <>
      <Pressable testID="eph-bubble" disabled={used} onPress={() => (m.mine ? void open() : setAsk(true))} accessibilityRole="button" accessibilityLabel={`${t(`smart.k_${e.contentKind}`)} · ${status}`}
        style={{ flexDirection: "row", alignItems: "center", gap: S(1.25), minWidth: 210, opacity: used ? 0.7 : 1 }}>
        <LinearGradient colors={used ? [C.surface3, C.surface3] : ["#8B5CF6", "#3B1A7A"]} style={{ width: 42, height: 42, borderRadius: 21, alignItems: "center", justifyContent: "center", borderWidth: used ? 0 : 2, borderColor: "rgba(229,178,58,0.6)" }}>
          <Icon name={used ? "check" : "lock"} size={20} color="#fff" />
        </LinearGradient>
        <View style={{ flexShrink: 1, gap: 2 }}>
          <Txt variant="bold" style={m.mine ? { color: "#fff" } : undefined}>{t(`smart.k_${e.contentKind}`)}</Txt>
          <Txt testID="eph-status" variant="faint" style={{ color: m.mine ? "#E8E0FF" : C.muted }}>{!m.mine && !used ? `${t("smart.tapOpen")} · ` : ""}{status}</Txt>
        </View>
      </Pressable>
      {ask && (
        <Sheet title={t("smart.confirmTitle")} onClose={() => setAsk(false)}>
          <Txt>{media ? t("smart.confirmMedia") : e.remaining === 1 ? t("smart.confirmOnce", { s: e.viewSeconds }) : e.remaining != null ? t("smart.confirmN", { n: e.remaining, s: e.viewSeconds }) : ""}</Txt>
          {!!e.expireAfterOpenSec && !e.myOpens && <Txt variant="muted">{t("smart.confirmTimed", { d: durText(e.expireAfterOpenSec, t) })}</Txt>}
          <Txt variant="faint">{t("smart.noDownload")}</Txt>
          <Row gap={1}>
            <Button title={t("common.cancel")} kind="secondary" style={{ flex: 1 }} onPress={() => setAsk(false)} />
            <Button title={t("smart.open")} style={{ flex: 1 }} onPress={() => void open()} testID="eph-confirm" />
          </Row>
        </Sheet>
      )}
      {view && <SecureViewer data={view} onClose={() => setView(null)} />}
    </>
  );
}

/**
 * يمنع تصوير الشاشة أثناء العرض حيث يدعمه النظام (Android يحجب الصورة كلياً)، ويبلغ المرسل إن كشف النظام لقطة (iOS).
 * لا يدّعي حماية مطلقة: يمكن دائماً تصوير الشاشة بجهاز آخر.
 */
function useCaptureGuard(messageId: string) {
  useEffect(() => {
    if (Platform.OS === "web") return;
    const tag = `eph:${messageId}`;
    let sub: { remove: () => void } | null = null;
    ScreenCapture.preventScreenCaptureAsync(tag).catch(() => {});
    try { sub = ScreenCapture.addScreenshotListener(() => { void api(`/messages/${messageId}/screenshot`, { method: "POST" }).catch(() => {}); }); } catch { /* غير مدعوم */ }
    return () => { sub?.remove(); ScreenCapture.allowScreenCaptureAsync(tag).catch(() => {}); };
  }, [messageId]);
}

export function SecureViewer({ data, onClose }: { data: Opened; onClose: () => void }) {
  const { t } = useI18n();
  const ins = useSafeAreaInsets();
  const c = data.content;
  const timed = !(c.media && (c.media.kind === "video" || c.media.kind === "audio"));
  const total = data.viewSeconds * 1000;
  const [left, setLeft] = useState(total);
  const [bg, setBg] = useState(false);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useCaptureGuard(data.id);
  useEffect(() => {
    if (!timed) return;
    const end = Date.now() + total;
    const tm = setInterval(() => { const l = end - Date.now(); setLeft(l); if (l <= 0) closeRef.current(); }, 200);
    return () => clearInterval(tm);
  }, [timed, total]);
  // التطبيق في الخلفية: يُخفى المحتوى (ولا يظهر في صورة مبدّل التطبيقات)
  useEffect(() => { const s = AppState.addEventListener("change", (st) => setBg(st !== "active")); return () => s.remove(); }, []);
  const src = c.media ? abs(c.media.urls.mp4 ?? c.media.urls.audio ?? c.media.urls.lg ?? c.media.urls.md ?? Object.values(c.media.urls)[0]) ?? "" : "";
  return (
    <Modal visible animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View testID="secure-viewer" style={{ flex: 1, backgroundColor: "#07040F", paddingTop: ins.top + S(1), paddingBottom: ins.bottom + S(1) }}>
        <View style={{ paddingHorizontal: S(2), gap: S(1) }}>
          {timed && <View style={{ height: 3, borderRadius: 2, backgroundColor: "rgba(255,255,255,0.2)", overflow: "hidden" }}><View style={{ height: 3, width: `${Math.max(0, (left / total) * 100)}%`, backgroundColor: C.gold }} /></View>}
          <Row>
            <Icon name="lock" size={14} color="#fff" />
            <Txt variant="small" style={{ color: "#fff", flex: 1 }}>{timed ? t("smart.closesIn", { s: clock(left) }) : t("smart.protectedMsg")}{data.remaining != null ? ` · ${t("smart.remaining", { n: data.remaining, total: data.opens + data.remaining })}` : ""}</Txt>
            <IconButton testID="sv-close" name="x" color="#fff" label={t("smart.close")} onPress={onClose} />
          </Row>
        </View>
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: S(2), opacity: bg ? 0 : 1 }}>
          {c.media?.kind === "image" && !!src && <Image source={{ uri: src }} style={{ width: "100%", height: "100%" }} contentFit="contain" cachePolicy="none" />}
          {c.media?.kind === "video" && !!src && <OnceVideo src={src} onEnd={onClose} />}
          {c.media?.kind === "audio" && !!src && <OnceAudio src={src} durationMs={c.meta.durationMs ?? c.media.durationMs ?? 0} onEnd={onClose} />}
          {!!c.body && <Txt testID="sv-text" style={{ color: "#fff", fontSize: 22, lineHeight: 34, textAlign: "center" }}>{c.body}</Txt>}
        </View>
        <Txt variant="faint" style={{ textAlign: "center", color: "rgba(255,255,255,0.6)", paddingHorizontal: S(2) }}>{Platform.OS === "android" ? t("smart.screenshotProtected") : t("smart.screenshotNote")}</Txt>
      </View>
    </Modal>
  );
}

function OnceVideo({ src, onEnd }: { src: string; onEnd: () => void }) {
  const player = useVideoPlayer(src, (p) => { p.loop = false; p.play(); });
  useEffect(() => registerPlayer(player), [player]);
  useEffect(() => { const s = player.addListener("playToEnd", onEnd); return () => s.remove(); }, [player, onEnd]);
  return <VideoView player={player} style={{ width: "100%", height: "100%" }} contentFit="contain" nativeControls={false} allowsPictureInPicture={false} />;
}

function OnceAudio({ src, durationMs, onEnd }: { src: string; durationMs: number; onEnd: () => void }) {
  const { t } = useI18n();
  const player = useAudioPlayer(src);
  const st = useAudioPlayerStatus(player);
  const ended = useRef(false);
  useEffect(() => { player.play(); }, [player]);
  useEffect(() => { if (st.didJustFinish && !ended.current) { ended.current = true; onEnd(); } }, [st.didJustFinish, onEnd]);
  const dur = (st.duration || durationMs / 1000) || 1;
  return (
    <Row testID="sv-voice" gap={1.5} style={{ width: "92%", padding: S(1.75), borderRadius: R.pill, backgroundColor: "rgba(255,255,255,0.08)" }}>
      <IconButton name={st.playing ? "pause" : "play"} color="#fff" label={st.playing ? t("chat.pause") : t("chat.play")} onPress={() => (st.playing ? player.pause() : player.play())} />
      <View style={{ flex: 1, height: 4, borderRadius: 2, backgroundColor: "rgba(255,255,255,0.2)", overflow: "hidden" }}><View style={{ height: 4, width: `${Math.min(100, (st.currentTime / dur) * 100)}%`, backgroundColor: C.gold }} /></View>
      <Txt variant="small" style={{ color: "#fff" }}>{clock((dur - st.currentTime) * 1000)}</Txt>
    </Row>
  );
}

export function TtlBadge({ expiresAt, now, color }: { expiresAt: string; now: number; color: string }) {
  const ms = new Date(expiresAt).getTime() - now;
  if (ms <= 0) return null;
  return <Row gap={0.25} testID="ttl-badge"><Icon name="clock" size={11} color={color} /><Txt variant="faint" style={{ color }}>{clock(ms)}</Txt></Row>;
}
