import type React from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, KeyboardAvoidingView, Platform, Pressable, Text, TextInput, View, useWindowDimensions, type GestureResponderEvent } from "react-native";
import { router } from "expo-router";
import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { timeAgo } from "@whsto/i18n";
import { api } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { useI18n } from "../../lib/i18n";
import { errorText } from "../../lib/errors";
import { confirmAction } from "../../lib/confirm";
import { useAsync } from "../../lib/useAsync";
import { haptic, useMotion } from "../../lib/motion";
import { C, FONT, R, S } from "../../lib/theme";
import { ActionSheet, Avatar, Button, Field, Loading, Row, Sheet, Txt, Verified, useToast } from "../ui";
import { Icon } from "../Icon";
import { Appear, FloatUp, Pressy } from "../motion";
import { GiftPicker } from "../Gifts";
import { ShareSheet } from "../ShareSheet";
import { REPORT_REASONS } from "../PostMenu";
import { StaticSticker, StoryCanvas, centeredBox } from "./StoryCanvas";
import { StorySettingsSheet } from "./Privacy";
import { AddToHighlight } from "./Highlights";
import { RATIO, REACTIONS, isExpired, mediaSrc, type Sticker, type StoryAuthor, type StoryGroup } from "./model";
import { useComposerInset } from "../../lib/keyboard";

const HOLD_MS = 220;
type Panel = null | "insights" | "settings" | "options" | "highlight" | "share" | "gift" | "report" | { question: number };

/**
 * عارض القصص (نفس سلوك الموقع): لمس جانب البداية للسابق والباقي للتالي، ضغط مطوّل للإيقاف،
 * سحب أفقي بين الأشخاص، سحب للأسفل للإغلاق، سحب للأعلى للرد (أو الإحصاءات لصاحب القصة).
 */
export function StoryViewer({ groups: initial, start, startStory, onClose, onChanged, onSeen }: {
  groups: StoryGroup[]; start: number; startStory?: number; onClose: () => void; onChanged?: () => void; onSeen?: (storyId: string) => void;
}) {
  const { t, rtl } = useI18n();
  const { user } = useAuth();
  const { reduced } = useMotion();
  const toast = useToast();
  const ins = useSafeAreaInsets();
  const bottomInset = useComposerInset();
  const win = useWindowDimensions();
  const [groups, setGroups] = useState(initial);
  const [gi, setGi] = useState(start);
  const [si, setSi] = useState(() => startStory ?? Math.max(0, initial[start]?.stories.findIndex((s) => !s.seen) ?? 0));
  const [pct, setPct] = useState(0);
  const [hold, setHold] = useState(false);
  const [manualPause, setManualPause] = useState(false);
  const [typing, setTyping] = useState(false);
  const [panel, setPanel] = useState<Panel>(null);
  const [muted, setMuted] = useState(false);
  const [ready, setReady] = useState(false);
  const [bg, setBg] = useState(false);
  const [reply, setReply] = useState("");
  const [floats, setFloats] = useState<Array<{ k: number; emoji: string; x: number }>>([]);
  const [pollResults, setPollResults] = useState<Record<string, Record<string, number>>>({});
  const floatSeq = useRef(0);
  const replyInput = useRef<React.ComponentRef<typeof TextInput>>(null);
  const elapsed = useRef(0);

  const g = groups[gi];
  const s = g?.stories[si];
  const own = !!s && !!user && (s.authorId ?? g.author.id) === user.id;
  const expired = s ? isExpired(s) : false;
  const paused = hold || manualPause || typing || panel !== null || bg || !ready;

  const close = useCallback(() => onClose(), [onClose]);
  const goNext = useCallback(() => {
    if (!g) return;
    if (si + 1 < g.stories.length) setSi(si + 1);
    else if (gi + 1 < groups.length) { setGi(gi + 1); setSi(Math.max(0, groups[gi + 1].stories.findIndex((x) => !x.seen))); }
    else close();
  }, [g, si, gi, groups, close]);
  const goPrev = useCallback(() => {
    if (si > 0) setSi(si - 1);
    else if (gi > 0) { setGi(gi - 1); setSi(0); }
    else { elapsed.current = 0; setPct(0); }
  }, [si, gi]);
  const nextGroup = () => { if (gi + 1 < groups.length) { setGi(gi + 1); setSi(0); } else close(); };
  const prevGroup = () => { if (gi > 0) { setGi(gi - 1); setSi(0); } };

  // قصة جديدة: تصفير التقدم وتسجيل المشاهدة (لا تُسجل لصاحبها ولا لقصص منتهية في الأبرز)
  useEffect(() => {
    elapsed.current = 0; setPct(0); setReady(s?.type === "text"); setReply("");
    if (s && !own && !s.seen && !expired) {
      api(`/stories/${s.id}/view`, { method: "POST" }).catch(() => {});
      onSeen?.(s.id);
      setGroups((gs) => gs.map((x, i) => (i === gi ? { ...x, stories: x.stories.map((y, j) => (j === si ? { ...y, seen: true } : y)) } : x)));
    }
  }, [s?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // وسائط لم تُحمَّل خلال 8 ثوانٍ: لا نعلق العارض
  useEffect(() => { if (ready || !s) return; const h = setTimeout(() => setReady(true), 8000); return () => clearTimeout(h); }, [ready, s]);
  useEffect(() => { const sub = AppState.addEventListener("change", (st) => setBg(st !== "active")); return () => sub.remove(); }, []);

  // مؤقت الصور والنصوص حسب المدة التي اختارها صاحب القصة (3–15 ثانية)
  useEffect(() => {
    if (!s || s.type === "video" || paused) return;
    const total = Math.max(3, Math.min(15, s.durationSec ?? 5)) * 1000;
    let last = Date.now();
    const iv = setInterval(() => {
      const now = Date.now();
      elapsed.current += Math.max(0, now - last); last = now;
      const f = Math.min(1, elapsed.current / total);
      setPct(f);
      if (f >= 1) { clearInterval(iv); goNext(); }
    }, 50);
    return () => clearInterval(iv);
  }, [s, paused, goNext]);

  // اللمس: نقرة / ضغط مطوّل / سحب
  const down = useRef<{ x: number; y: number; lx: number; timer: ReturnType<typeof setTimeout> | null; held: boolean } | null>(null);
  const avail = win.height - ins.top - ins.bottom;
  const frameW = Math.min(win.width, avail / RATIO);
  const frameH = frameW * RATIO;
  const frameTop = ins.top + (avail - frameH) / 2;
  const onGrant = (e: GestureResponderEvent) => {
    const d = { x: e.nativeEvent.pageX, y: e.nativeEvent.pageY, lx: e.nativeEvent.locationX, timer: null as ReturnType<typeof setTimeout> | null, held: false };
    d.timer = setTimeout(() => { d.held = true; setHold(true); haptic.light(); }, HOLD_MS);
    down.current = d;
  };
  const onRelease = (e: GestureResponderEvent) => {
    const d = down.current; down.current = null;
    if (!d) return;
    if (d.timer) clearTimeout(d.timer);
    setHold(false);
    const dx = e.nativeEvent.pageX - d.x, dy = e.nativeEvent.pageY - d.y;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) { ((dx < 0) !== rtl ? nextGroup : prevGroup)(); return; }
    if (dy > 90) { close(); return; }
    if (dy < -60) { swipeUp(); return; }
    if (d.held) return;
    const rel = d.lx / frameW;
    const startSide = rtl ? rel > 0.7 : rel < 0.3;
    (startSide ? goPrev : goNext)();
  };
  const onTerminate = () => { if (down.current?.timer) clearTimeout(down.current.timer); down.current = null; setHold(false); };
  const swipeUp = () => {
    if (own) { setPanel("insights"); return; }
    if (s?.allowReplies !== false && !expired) replyInput.current?.focus();
    else if (s?.allowShare !== false) setPanel("share");
    else toast(t("stories.replyOff"));
  };

  if (!g || !s) return <View style={{ flex: 1, backgroundColor: "#000" }}><Loading /></View>;
  const nextStory = g.stories[si + 1] ?? groups[gi + 1]?.stories[0];

  const send = async () => {
    const body = reply.trim();
    if (!body) return;
    try { await api(`/stories/${s.id}/reply`, { body: { body } }); setReply(""); replyInput.current?.blur(); toast(t("stories.replySent")); } catch (e) { toast(errorText(e, t)); }
  };
  const react = async (r: string) => {
    haptic.light();
    const k = ++floatSeq.current;
    if (!reduced) setFloats((f) => [...f.slice(-6), { k, emoji: r, x: 30 + ((k * 23) % 40) }]);
    try { await api(`/stories/${s.id}/react`, { body: { reaction: r } }); } catch (e) { toast(errorText(e, t)); }
  };
  const vote = async (i: number, value: string) => {
    try {
      const r = await api<{ results: Array<{ value: string; n: number }> | null }>(`/stories/${s.id}/interact`, { body: { stickerIndex: i, value } });
      setPollResults((p) => ({ ...p, [`${s.id}:${i}`]: Object.fromEntries((r.results ?? []).map((x) => [x.value, x.n])) }));
      haptic.success(); toast(t("stories.voted"));
    } catch (e) { toast(errorText(e, t)); }
  };
  const remove = async () => {
    setManualPause(true);
    const ok = await confirmAction(t("stories.remove"), t("stories.deleteConfirm"), t("common.delete"), t("common.cancel"));
    setManualPause(false);
    if (!ok) return;
    try {
      await api(`/stories/${s.id}`, { method: "DELETE" });
      toast(t("stories.deleted"));
      onChanged?.();
      const left = g.stories.filter((x) => x.id !== s.id);
      if (!left.length) { const rest = groups.filter((_, i) => i !== gi); if (!rest.length) { close(); return; } setGroups(rest); setGi(Math.min(gi, rest.length - 1)); setSi(0); return; }
      setGroups((gs) => gs.map((x, i) => (i === gi ? { ...x, stories: left } : x)));
      setSi(Math.min(si, left.length - 1));
    } catch (e) { toast(errorText(e, t)); }
  };
  const report = async (reason: string) => {
    try { await api("/reports", { body: { targetType: "story", targetId: s.id, reason } }); toast(t("report.sent")); } catch (e) { toast(errorText(e, t)); }
  };

  const interactive = !own && !expired && !!s.stickers?.length;
  const stop = { onStartShouldSetResponder: () => true, onResponderTerminationRequest: () => false };
  const renderSticker = (st: Sticker, i: number) => {
    if (own || expired) return <StaticSticker s={st} />;
    if (st.type === "poll") {
      const res = pollResults[`${s.id}:${i}`];
      if (res) return <StaticSticker s={st} results={res} />;
      return (
        <View {...stop} style={{ minWidth: 160, maxWidth: 260, gap: 6, padding: 12, borderRadius: 14, backgroundColor: "rgba(255,255,255,0.95)" }}>
          <Text style={{ color: "#16131F", fontFamily: FONT.bold, fontSize: 15, textAlign: "center" }}>{st.question}</Text>
          {st.options.map((o) => (
            <Pressable key={o} onPress={() => vote(i, o)} accessibilityRole="button" testID="story-poll-opt" style={({ pressed }) => ({ paddingVertical: 8, paddingHorizontal: 10, borderRadius: 10, backgroundColor: pressed ? "#e0d8f5" : "#f0ecfa" })}>
              <Text style={{ color: "#16131F", fontFamily: FONT.bold, fontSize: 14, textAlign: "center" }}>{o}</Text>
            </Pressable>
          ))}
        </View>
      );
    }
    if (st.type === "question") {
      return (
        <Pressable {...stop} onPress={() => setPanel({ question: i })} accessibilityRole="button" testID="story-question" style={{ minWidth: 160, maxWidth: 260, gap: 6, padding: 12, borderRadius: 14, backgroundColor: "rgba(255,255,255,0.95)" }}>
          <Text style={{ color: "#16131F", fontFamily: FONT.bold, fontSize: 15, textAlign: "center" }}>{st.prompt}</Text>
          <View style={{ backgroundColor: "#eee8fb", borderRadius: 10, padding: 8 }}><Text style={{ color: "#6b6480", fontSize: 13, textAlign: "center" }}>{t("stories.answer")}</Text></View>
        </Pressable>
      );
    }
    return <View {...stop}><StaticSticker s={st} /></View>;
  };

  const ownerActions = [
    ...(!expired ? [{ label: t("stories.settings"), icon: "settings", onPress: () => setPanel("settings") }] : []),
    { label: t("stories.addToHighlight"), icon: "star", onPress: () => setPanel("highlight") },
    { label: t("stories.share"), icon: "send", onPress: () => setPanel("share") },
    { label: t("stories.remove"), icon: "trash", destructive: true, onPress: () => { void remove(); } },
  ];
  const viewerActions = [
    ...(s.allowShare !== false ? [{ label: t("stories.share"), icon: "send", onPress: () => setPanel("share") }] : []),
    { label: t("report.title"), icon: "flag", destructive: true, onPress: () => setPanel("report") },
  ];
  const glass = { backgroundColor: "rgba(0,0,0,0.35)", borderRadius: 22, alignItems: "center", justifyContent: "center" } as const;
  const headBtn = (name: string, label: string, onPress: () => void, testID?: string, slash?: boolean) => (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} hitSlop={8} testID={testID} style={{ padding: 6 }}>
      <Icon name={name} color="#fff" size={22} />
      {slash && <View style={{ position: "absolute", top: 17, left: 4, width: 26, height: 2, backgroundColor: "#fff", transform: [{ rotate: "-45deg" }] }} />}
    </Pressable>
  );

  return (
    <View style={{ flex: 1, backgroundColor: "#000", direction: rtl ? "rtl" : "ltr" }} testID="story-viewer">
      <View style={{ flex: 1, paddingTop: ins.top, paddingBottom: ins.bottom, alignItems: "center", justifyContent: "center" }}>
        <Appear key={`${gi}`} kind={reduced ? "fade" : "zoom"}>
          {/* الملصقات التفاعلية تُرسم في طبقة اللمس أدناه (فوقها)، لذا لا تُكرر داخل الإطار */}
          <StoryCanvas key={s.id} story={s} width={frameW} playing={!paused} muted={muted} renderSticker={interactive ? () => null : undefined}
            onReady={() => setReady(true)} onVideoProgress={setPct} onVideoEnd={goNext} style={{ borderRadius: frameW < win.width ? R.lg : 0 }} />
        </Appear>
        {/* طبقة اللمس فوق الوسائط وتحت الأزرار */}
        <View testID="story-tap" style={{ position: "absolute", top: frameTop, left: (win.width - frameW) / 2, width: frameW, height: frameH }}
          onStartShouldSetResponder={() => true} onMoveShouldSetResponder={() => true} onResponderTerminationRequest={() => false}
          onResponderGrant={onGrant} onResponderRelease={onRelease} onResponderTerminate={onTerminate}>
          {interactive && s.stickers?.map((st, i) => (
            <View key={i} pointerEvents="box-none" style={centeredBox(st.x, st.y, frameW, frameH, 0.8, 0.6)}>{renderSticker(st, i)}</View>
          ))}
        </View>
      </View>

      {/* أشرطة التقدم والرأس */}
      <LinearGradient pointerEvents="box-none" colors={["rgba(0,0,0,0.55)", "transparent"]} style={{ position: "absolute", top: 0, start: 0, end: 0, paddingTop: ins.top + S(1), paddingHorizontal: S(1.5), paddingBottom: S(3), opacity: hold ? 0 : 1 }}>
        <Row gap={0.5}>
          {g.stories.map((x, i) => (
            <View key={x.id} testID="story-progress" style={{ flex: 1, height: 3, borderRadius: 2, backgroundColor: "rgba(255,255,255,0.3)", overflow: "hidden" }}>
              <View style={{ height: 3, width: `${i < si ? 100 : i === si ? pct * 100 : 0}%`, backgroundColor: "#fff" }} />
            </View>
          ))}
        </Row>
        <Row style={{ marginTop: S(1.5) }}>
          <Pressable onPress={() => { close(); router.push(`/u/${g.author.username}`); }} accessibilityRole="link"><Avatar uri={g.author.avatarUrl} name={g.author.displayName} size={36} userId={g.author.id} showStory={false} open={false} /></Pressable>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Row gap={0.5}><Txt variant="bold" style={{ color: "#fff", flexShrink: 1 }} numberOfLines={1}>{g.title ?? g.author.displayName}</Txt>{!g.title && <Verified type={g.author.verifiedType} size={14} />}</Row>
            {s.createdAt && <Txt variant="faint" style={{ color: "rgba(255,255,255,0.8)" }}>{timeAgo(s.createdAt, t)}{expired ? ` · ${t("stories.expiredTag")}` : ""}</Txt>}
          </View>
          {(s.type === "video" || !!s.music) && headBtn("volume", muted ? t("stories.soundOn") : t("stories.soundOff"), () => setMuted((m) => !m), "story-mute", muted)}
          {headBtn(manualPause ? "play" : "pause", manualPause ? t("stories.play") : t("stories.pause"), () => setManualPause((p) => !p), "story-pause")}
          {headBtn("more", t("stories.options"), () => setPanel("options"), "story-options")}
          {headBtn("x", t("common.close"), close, "story-close")}
        </Row>
      </LinearGradient>

      {/* الأسفل: لصاحب القصة الإحصاءات والأبرز، وللمشاهد التفاعل والرد والهدية والمشاركة */}
      <KeyboardAvoidingView pointerEvents="box-none" behavior="padding" style={{ position: "absolute", bottom: 0, start: 0, end: 0, opacity: hold ? 0 : 1 }}>
        <LinearGradient colors={["transparent", "rgba(0,0,0,0.7)"]} style={{ paddingHorizontal: S(1.5), paddingTop: S(3), paddingBottom: bottomInset + S(1.5), gap: S(1) }}>
          {own ? (
            <Row style={{ justifyContent: "center" }} gap={1}>
              <Pressable onPress={() => setPanel("insights")} accessibilityRole="button" testID="story-insights" style={[glass, { flexDirection: "row", gap: 6, paddingHorizontal: S(2), height: 40 }]}>
                <Icon name="eye" color="#fff" size={18} /><Txt style={{ color: "#fff", fontFamily: FONT.semibold }}>{s.viewCount ?? 0} · {t("stories.viewers")}</Txt>
              </Pressable>
              <Pressable onPress={() => setPanel("highlight")} accessibilityRole="button" style={[glass, { flexDirection: "row", gap: 6, paddingHorizontal: S(2), height: 40 }]}>
                <Icon name="star" color="#fff" size={18} /><Txt style={{ color: "#fff", fontFamily: FONT.semibold }}>{t("stories.addToHighlight")}</Txt>
              </Pressable>
            </Row>
          ) : !expired && (<>
            <Row style={{ justifyContent: "center" }} gap={1.5}>
              {REACTIONS.map((r) => <Pressy key={r} onPress={() => react(r)} accessibilityRole="button" accessibilityLabel={r} hitSlop={6} scaleTo={0.8} testID="story-react"><Txt style={{ fontSize: 28, lineHeight: 36 }}>{r}</Txt></Pressy>)}
            </Row>
            <Row gap={0.75}>
              {s.allowReplies !== false ? (
                <TextInput ref={replyInput} value={reply} onChangeText={setReply} onFocus={() => setTyping(true)} onBlur={() => setTyping(false)} placeholder={t("stories.reply")} placeholderTextColor="rgba(255,255,255,0.6)"
                  onSubmitEditing={send} returnKeyType="send" maxLength={1000} accessibilityLabel={t("stories.reply")} testID="story-reply"
                  style={{ flex: 1, minWidth: 0, height: 44, borderRadius: R.pill, borderWidth: 1, borderColor: "rgba(255,255,255,0.4)", paddingHorizontal: S(2), color: "#fff", fontFamily: FONT.regular, textAlign: rtl ? "right" : "left" }} />
              ) : <View style={[glass, { flex: 1, height: 44, alignItems: "flex-start", paddingHorizontal: S(2) }]}><Txt variant="faint" style={{ color: "#fff" }}>{t("stories.replyOff")}</Txt></View>}
              {reply.trim() ? (
                <Pressable onPress={send} accessibilityRole="button" accessibilityLabel={t("common.send")} testID="story-reply-send" style={[glass, { width: 44, height: 44, backgroundColor: C.purple }]}><Icon name="send" color="#fff" size={20} /></Pressable>
              ) : (<>
                <Pressable onPress={() => setPanel("gift")} accessibilityRole="button" accessibilityLabel={t("stories.gift")} testID="story-gift" style={[glass, { width: 44, height: 44 }]}><Icon name="gift" color="#fff" size={20} /></Pressable>
                {s.allowShare !== false && <Pressable onPress={() => setPanel("share")} accessibilityRole="button" accessibilityLabel={t("stories.share")} testID="story-share" style={[glass, { width: 44, height: 44 }]}><Icon name="send" color="#fff" size={20} /></Pressable>}
              </>)}
            </Row>
          </>)}
        </LinearGradient>
      </KeyboardAvoidingView>

      <View pointerEvents="none" style={{ position: "absolute", bottom: ins.bottom + 120, start: 0, end: 0, height: 320 }}>
        {floats.map((f) => <FloatUp key={f.k} testID="story-float" distance={280} duration={1800} style={{ bottom: 0, left: `${f.x}%` }} onDone={() => setFloats((x) => x.filter((y) => y.k !== f.k))}><Txt style={{ fontSize: 40, lineHeight: 50 }}>{f.emoji}</Txt></FloatUp>)}
      </View>
      {hold && <View pointerEvents="none" style={{ position: "absolute", top: "45%", alignSelf: "center", padding: S(2), borderRadius: 40, backgroundColor: "rgba(0,0,0,0.4)" }}><Icon name="pause" color="#fff" size={28} /></View>}
      {/* تحميل مسبق لصورة القصة التالية */}
      {nextStory?.media && nextStory.type === "image" && <Image source={{ uri: mediaSrc(nextStory.media) }} style={{ width: 1, height: 1, opacity: 0, position: "absolute" }} />}

      <ActionSheet visible={panel === "options"} onClose={() => setPanel(null)} title={t("stories.options")} actions={own ? ownerActions : viewerActions} />
      <ActionSheet visible={panel === "report"} onClose={() => setPanel(null)} title={t("report.title")} actions={REPORT_REASONS.map((r) => ({ label: t(`report.reasons.${r}`), onPress: () => { void report(r); } }))} />
      {panel === "insights" && <Insights storyId={s.id} stickers={s.stickers ?? []} onClose={() => setPanel(null)} />}
      {panel === "settings" && <StorySettingsSheet story={s} onClose={() => setPanel(null)} onSaved={(p) => { setGroups((gs) => gs.map((x, i) => (i === gi ? { ...x, stories: x.stories.map((y) => (y.id === s.id ? { ...y, ...p } : y)) } : x))); onChanged?.(); }} />}
      {panel === "highlight" && <AddToHighlight storyId={s.id} onClose={() => setPanel(null)} />}
      {panel === "share" && <ShareSheet storyId={s.id} onClose={() => setPanel(null)} />}
      {panel === "gift" && <GiftPicker receiverId={g.author.id} receiverName={g.author.displayName} storyId={s.id} onClose={() => setPanel(null)} />}
      {typeof panel === "object" && panel !== null && <QuestionSheet storyId={s.id} index={panel.question} prompt={(s.stickers?.[panel.question] as { prompt?: string })?.prompt ?? ""} onClose={() => setPanel(null)} />}
    </View>
  );
}

function QuestionSheet({ storyId, index, prompt, onClose }: { storyId: string; index: number; prompt: string; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [v, setV] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (!v.trim()) return;
    setBusy(true);
    try { await api(`/stories/${storyId}/interact`, { body: { stickerIndex: index, value: v.trim() } }); toast(t("stories.answered")); onClose(); } catch (e) { toast(errorText(e, t)); } finally { setBusy(false); }
  };
  return (
    <Sheet title={prompt} onClose={onClose}>
      <Field multiline autoFocus maxLength={500} placeholder={t("stories.answer")} value={v} onChangeText={setV} testID="question-input" />
      <Button full icon="send" title={t("common.send")} loading={busy} disabled={!v.trim()} onPress={submit} testID="question-send" />
    </Sheet>
  );
}

type Insight = { viewCount: number; reactions: number; replies: number; viewers: Array<StoryAuthor & { reaction: string | null; viewedAt: string }>; interactions: Array<StoryAuthor & { stickerIndex: number; kind: string; value: string }> };

/** لصاحب القصة: المشاهدون وتفاعلاتهم وإجابات الملصقات */
function Insights({ storyId, stickers, onClose }: { storyId: string; stickers: Sticker[]; onClose: () => void }) {
  const { t } = useI18n();
  const s = useAsync(() => api<Insight>(`/stories/${storyId}/insights`), [storyId]);
  const d = s.data;
  const stat = (n: number, label: string) => <View style={{ alignItems: "center", flex: 1 }}><Txt variant="h2">{n}</Txt><Txt variant="faint">{label}</Txt></View>;
  return (
    <Sheet title={t("stories.viewers")} onClose={onClose}>
      {!d ? (s.error ? <Txt variant="muted">{errorText(s.error, t)}</Txt> : <Loading />) : (
        <View style={{ gap: S(1.5) }} testID="story-insights-list">
          <Row>{stat(d.viewCount, t("stories.views"))}{stat(d.reactions, t("stories.reactions"))}{stat(d.replies, t("stories.replies"))}</Row>
          {d.interactions.length > 0 && (
            <View style={{ gap: S(1) }}>
              <Txt variant="label">{t("stories.interactions")}</Txt>
              {stickers.map((st, i) => {
                const items = d.interactions.filter((x) => x.stickerIndex === i);
                if (!items.length) return null;
                if (st.type === "poll") {
                  const counts = Object.fromEntries(st.options.map((o) => [o, items.filter((x) => x.value === o).length]));
                  return <View key={i} style={{ alignItems: "center" }}><StaticSticker s={st} results={counts} inert /></View>;
                }
                return (
                  <View key={i} style={{ gap: 4 }}>
                    {st.type === "question" && <Txt variant="bold">{st.prompt}</Txt>}
                    {items.map((x, j) => <Row key={j} gap={1}><Avatar uri={x.avatarUrl} name={x.displayName} size={24} /><Txt variant="small" style={{ flex: 1 }}><Txt variant="bold">{x.displayName}</Txt> · {x.value}</Txt></Row>)}
                  </View>
                );
              })}
            </View>
          )}
          {d.viewers.length ? d.viewers.map((v) => (
            <Row key={v.id} gap={1.5}>
              <Avatar uri={v.avatarUrl} name={v.displayName} size={40} userId={v.id} open={false} />
              <View style={{ flex: 1, minWidth: 0 }}><Txt variant="bold" numberOfLines={1}>{v.displayName}</Txt><Txt variant="faint">@{v.username} · {timeAgo(v.viewedAt, t)}</Txt></View>
              {v.reaction ? <Txt style={{ fontSize: 22, lineHeight: 30 }}>{v.reaction}</Txt> : null}
            </Row>
          )) : <Txt variant="muted" style={{ textAlign: "center", padding: S(2) }}>{t("stories.noViewers")}</Txt>}
        </View>
      )}
    </Sheet>
  );
}
