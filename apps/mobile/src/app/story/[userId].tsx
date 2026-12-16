import { useEffect, useRef, useState } from "react";
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, TextInput, View, useWindowDimensions } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import { useVideoPlayer, VideoView } from "expo-video";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { timeAgo } from "@whsto/i18n";
import { api, abs } from "../../lib/api";
import { useI18n } from "../../lib/i18n";
import { errorText } from "../../lib/errors";
import { confirmAction } from "../../lib/confirm";
import { C, FONT, G, R, S } from "../../lib/theme";
import { Avatar, Loading, Row, Txt, Verified, useToast } from "../../components/ui";
import { Icon } from "../../components/Icon";
import { fetchStories, storyCache, type Story, type StoryGroup } from "../../components/Stories";
import { Appear, FloatUp, Pressy } from "../../components/motion";
import { haptic } from "../../lib/motion";

const IMAGE_MS = 5000;
const REACTIONS = ["❤️", "🔥", "😂", "😮", "😢", "👏"];

function StoryVideo({ uri, paused, onEnd }: { uri: string; paused: boolean; onEnd: () => void }) {
  const player = useVideoPlayer(uri, (p) => { p.loop = false; p.play(); });
  useEffect(() => { if (paused) player.pause(); else player.play(); }, [paused, player]);
  useEffect(() => { const sub = player.addListener("playToEnd", onEnd); return () => sub.remove(); }, [player, onEnd]);
  return <VideoView player={player} style={{ flex: 1 }} contentFit="contain" nativeControls={false} />;
}

/** عارض القصص بملء الشاشة: تقدّم تلقائي، لمس للتنقل، ردود وتفاعلات، ومشاهدون وحذف للمؤلف */
export default function StoryViewer() {
  const { userId } = useLocalSearchParams<{ userId: string }>();
  const { t, rtl } = useI18n();
  const toast = useToast();
  const ins = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const [groups, setGroups] = useState<StoryGroup[] | null>(() => (storyCache.get().length ? storyCache.get() : null));
  const [gi, setGi] = useState(-1);
  const [si, setSi] = useState(0);
  const [pct, setPct] = useState(0);
  const [paused, setPaused] = useState(false);
  const [reply, setReply] = useState("");
  const [viewers, setViewers] = useState<null | { viewCount: number; viewers: Record<string, any>[] }>(null);
  const [floats, setFloats] = useState<{ k: number; emoji: string; x: number }[]>([]);
  const floatSeq = useRef(0);

  useEffect(() => { if (!groups) fetchStories().then(setGroups).catch((e) => { toast(errorText(e, t)); router.back(); }); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!groups || gi !== -1) return;
    const i = groups.findIndex((g) => g.author.id === userId);
    if (i < 0) { toast(t("stories.expired")); router.back(); return; }
    setGi(i); setSi(Math.max(0, groups[i].stories.findIndex((s) => !s.seen)));
  }, [groups]); // eslint-disable-line react-hooks/exhaustive-deps

  const g = groups && gi >= 0 ? groups[gi] : undefined;
  const s: Story | undefined = g?.stories[si];
  const close = () => router.back();
  const next = () => { if (!g) return; if (si + 1 < g.stories.length) setSi(si + 1); else if (groups && gi + 1 < groups.length) { setGi(gi + 1); setSi(0); } else close(); };
  const prev = () => { if (si > 0) setSi(si - 1); else if (gi > 0 && groups) { setGi(gi - 1); setSi(0); } };

  // تسجيل المشاهدة مرة واحدة لكل قصة (لا تُسجَّل لقصص المستخدم نفسه)
  useEffect(() => {
    if (!s || !g) return;
    setPct(0);
    if (!g.isSelf && !s.seen) {
      api(`/stories/${s.id}/view`, { method: "POST" }).catch(() => {});
      setGroups(storyCache.markSeen(s.id));
    }
  }, [s?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // مؤقت الصور والنصوص؛ الفيديو يتقدم بانتهاء التشغيل
  useEffect(() => {
    if (!s || paused || s.type === "video") return;
    const base = Date.now() - (pct / 100) * IMAGE_MS;
    const iv = setInterval(() => {
      const p = Math.min(100, ((Date.now() - base) / IMAGE_MS) * 100);
      setPct(p);
      if (p >= 100) { clearInterval(iv); next(); }
    }, 50);
    return () => clearInterval(iv);
  }, [s?.id, paused]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!g || !s) return <View style={{ flex: 1, backgroundColor: "#000" }}><Loading /></View>;

  const sendReply = async () => {
    const body = reply.trim(); if (!body) return;
    try { await api(`/stories/${s.id}/reply`, { body: { body } }); setReply(""); toast(t("stories.replySent")); } catch (e) { toast(errorText(e, t)); }
  };
  const react = async (r: string) => {
    // التفاعل يطفو من الشريط للأعلى فوراً، ثم يؤكده الخادم
    haptic.light();
    const k = ++floatSeq.current;
    setFloats((f) => [...f.slice(-6), { k, emoji: r, x: 30 + ((k * 23) % 40) }]);
    try { await api(`/stories/${s.id}/react`, { body: { reaction: r } }); toast(r); } catch (e) { toast(errorText(e, t)); }
  };
  const remove = async () => {
    setPaused(true);
    if (!(await confirmAction(t("stories.remove"), "", t("common.delete"), t("common.cancel")))) { setPaused(false); return; }
    try {
      await api(`/stories/${s.id}`, { method: "DELETE" });
      const left = g.stories.length - 1;
      const updated = storyCache.remove(s.id);
      if (!left) { close(); return; }
      setGroups(updated); setSi(Math.min(si, left - 1)); setPaused(false);
    } catch (e) { toast(errorText(e, t)); setPaused(false); }
  };
  const openViewers = async () => {
    setPaused(true);
    try { setViewers(await api(`/stories/${s.id}/insights`)); } catch (e) { toast(errorText(e, t)); setPaused(false); }
  };
  const media = s.media as { urls: Record<string, string> } | null;
  const imgUri = media ? abs(media.urls.lg ?? media.urls.md ?? Object.values(media.urls)[0]) : undefined;
  const vidUri = media ? abs(media.urls.mp4 ?? media.urls.video) : undefined;
  const solid = typeof s.background === "string" && /^#[0-9a-f]{3,8}$/i.test(s.background) ? s.background : null;
  // لمس النصف الأيمن/الأيسر يتبع اتجاه القراءة
  const tap = (x: number) => { const leftHalf = x < width / 3; if (leftHalf !== rtl) prev(); else next(); };

  return (
    <View style={{ flex: 1, backgroundColor: "#000", direction: rtl ? "rtl" : "ltr" }}>
      <Pressable style={{ flex: 1 }} onPress={(e) => tap(e.nativeEvent.locationX)} onLongPress={() => setPaused(true)} onPressOut={() => paused && !viewers && setPaused(false)} accessibilityLabel={t("common.next")}>
        {/* كل قصة تظهر بتلاشٍ ناعم عند الانتقال إليها */}
        <Appear key={s.id} kind="fade" style={{ flex: 1 }}>
        {s.type === "text" ? (
          solid ? <View style={{ flex: 1, backgroundColor: solid, alignItems: "center", justifyContent: "center", padding: S(4) }}><Txt style={{ color: "#fff", fontSize: 28, lineHeight: 42, fontFamily: FONT.bold, textAlign: "center" }}>{s.text}</Txt></View>
            : <LinearGradient colors={G.brand} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: S(4) }}><Txt style={{ color: "#fff", fontSize: 28, lineHeight: 42, fontFamily: FONT.bold, textAlign: "center" }}>{s.text}</Txt></LinearGradient>
        ) : s.type === "video" && vidUri ? (
          <StoryVideo key={s.id} uri={vidUri} paused={paused} onEnd={next} />
        ) : (
          <Image source={{ uri: imgUri }} style={{ flex: 1 }} contentFit="contain" />
        )}
        </Appear>
        {s.type !== "text" && s.text ? <Txt style={{ position: "absolute", bottom: 120, start: S(2), end: S(2), color: "#fff", textAlign: "center", fontFamily: FONT.semibold, fontSize: 18, textShadowColor: "#000", textShadowRadius: 6 }}>{s.text}</Txt> : null}
      </Pressable>

      {/* أشرطة التقدم والرأس */}
      <LinearGradient colors={["rgba(0,0,0,0.6)", "transparent"]} style={{ position: "absolute", top: 0, start: 0, end: 0, paddingTop: ins.top + S(1), paddingHorizontal: S(1.5), paddingBottom: S(3) }} pointerEvents="box-none">
        <Row gap={0.5}>
          {g.stories.map((x, i) => (
            <View key={x.id} style={{ flex: 1, height: 3, borderRadius: 2, backgroundColor: "rgba(255,255,255,0.3)", overflow: "hidden" }}>
              <View style={{ height: 3, width: `${i < si ? 100 : i === si ? (s.type === "video" ? 100 : pct) : 0}%`, backgroundColor: "#fff" }} />
            </View>
          ))}
        </Row>
        <Row style={{ marginTop: S(1.5) }}>
          <Pressable onPress={() => router.push(`/u/${g.author.username}`)} accessibilityRole="link"><Avatar uri={g.author.avatarUrl} name={g.author.displayName} size={36} /></Pressable>
          <View style={{ flex: 1 }}>
            <Row gap={0.5}><Txt variant="bold" style={{ color: "#fff" }} numberOfLines={1}>{g.author.displayName}</Txt><Verified type={g.author.verifiedType} size={14} /></Row>
            <Txt variant="faint" style={{ color: "rgba(255,255,255,0.75)" }}>{timeAgo(s.createdAt, t)}</Txt>
          </View>
          {g.isSelf && <Pressable onPress={remove} accessibilityRole="button" accessibilityLabel={t("stories.remove")} hitSlop={10} style={{ padding: 6 }}><Icon name="trash" color="#fff" size={22} /></Pressable>}
          <Pressable onPress={close} accessibilityRole="button" accessibilityLabel={t("common.close")} hitSlop={10} style={{ padding: 6 }}><Icon name="x" color="#fff" size={24} /></Pressable>
        </Row>
      </LinearGradient>

      {/* الأسفل: مشاهدون للمؤلف، أو رد وتفاعل للمشاهد */}
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ position: "absolute", bottom: 0, start: 0, end: 0 }}>
        <LinearGradient colors={["transparent", "rgba(0,0,0,0.7)"]} style={{ paddingHorizontal: S(1.5), paddingTop: S(3), paddingBottom: ins.bottom + S(1.5), gap: S(1) }}>
          {g.isSelf ? (
            <Pressable onPress={openViewers} accessibilityRole="button" style={{ alignSelf: "center", flexDirection: "row", alignItems: "center", gap: 6, padding: S(1) }}>
              <Icon name="eye" color="#fff" size={20} /><Txt style={{ color: "#fff", fontFamily: FONT.semibold }}>{t("stories.viewers")}{s.viewCount != null ? ` · ${s.viewCount}` : ""}</Txt>
            </Pressable>
          ) : (
            <>
              <Row style={{ justifyContent: "center" }} gap={1.5}>
                {REACTIONS.map((r) => <Pressy key={r} onPress={() => react(r)} accessibilityRole="button" accessibilityLabel={r} hitSlop={6} scaleTo={0.8}><Txt style={{ fontSize: 28, lineHeight: 36 }}>{r}</Txt></Pressy>)}
              </Row>
              {s.allowReplies !== false && (
                <Row>
                  <TextInput value={reply} onChangeText={setReply} onFocus={() => setPaused(true)} onBlur={() => setPaused(false)} placeholder={t("stories.reply")} placeholderTextColor="rgba(255,255,255,0.6)" onSubmitEditing={sendReply} returnKeyType="send"
                    style={{ flex: 1, minWidth: 0, height: 46, borderRadius: R.pill, borderWidth: 1, borderColor: "rgba(255,255,255,0.4)", paddingHorizontal: S(2), color: "#fff", fontFamily: FONT.regular, textAlign: rtl ? "right" : "left" }} />
                  <Pressable onPress={sendReply} disabled={!reply.trim()} accessibilityRole="button" accessibilityLabel={t("common.send")} style={{ opacity: reply.trim() ? 1 : 0.5 }}>
                    <LinearGradient colors={G.primary} style={{ width: 46, height: 46, borderRadius: 23, alignItems: "center", justifyContent: "center" }}><Icon name="send" color="#fff" size={20} /></LinearGradient>
                  </Pressable>
                </Row>
              )}
            </>
          )}
        </LinearGradient>
      </KeyboardAvoidingView>

      <View pointerEvents="none" style={{ position: "absolute", bottom: ins.bottom + 120, start: 0, end: 0, height: 320 }}>
        {floats.map((f) => <FloatUp key={f.k} testID="story-float" distance={280} duration={1800} style={{ bottom: 0, left: `${f.x}%` }} onDone={() => setFloats((x) => x.filter((y) => y.k !== f.k))}><Txt style={{ fontSize: 40, lineHeight: 50 }}>{f.emoji}</Txt></FloatUp>)}
      </View>
      <Modal visible={!!viewers} transparent animationType="slide" onRequestClose={() => { setViewers(null); setPaused(false); }}>
        <Pressable style={{ flex: 1, backgroundColor: C.overlay }} onPress={() => { setViewers(null); setPaused(false); }} />
        <View style={{ maxHeight: "60%", backgroundColor: C.surface, borderTopLeftRadius: R.xl, borderTopRightRadius: R.xl, padding: S(2), paddingBottom: ins.bottom + S(2), direction: rtl ? "rtl" : "ltr" }}>
          <Txt variant="title">{t("stories.viewers")} · {viewers?.viewCount ?? 0}</Txt>
          <ScrollView contentContainerStyle={{ gap: S(1.5), paddingTop: S(1.5) }}>
            {viewers?.viewers.length ? viewers.viewers.map((v) => (
              <Row key={v.id}>
                <Avatar uri={v.avatarUrl} name={v.displayName} size={40} />
                <View style={{ flex: 1 }}><Txt variant="bold" numberOfLines={1}>{v.displayName}</Txt><Txt variant="faint">@{v.username}</Txt></View>
                {v.reaction ? <Txt style={{ fontSize: 22 }}>{v.reaction}</Txt> : null}
              </Row>
            )) : <Txt variant="muted">{t("stories.noViewers")}</Txt>}
          </ScrollView>
        </View>
      </Modal>
    </View>
  );
}
