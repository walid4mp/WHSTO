import { memo, useCallback, useEffect, useRef, useState } from "react";
import { PostLinkButton } from "../../components/PostLink";
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View, useWindowDimensions, type ListViewToken } from "react-native";
import { Image } from "expo-image";
import { useVideoPlayer, VideoView, type VideoPlayer } from "expo-video";
import { useEvent } from "expo";
import { router, useIsFocused, useLocalSearchParams } from "expo-router";
import { useBottomTabBarHeight } from "expo-router/tabs";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Animated, { useAnimatedStyle, useSharedValue, withDelay, withSequence, withSpring, withTiming } from "react-native-reanimated";
import { GestureDetector, useExclusiveGestures, useTapGesture } from "react-native-gesture-handler";
import { api, abs, isTransientError, onReconnected } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { useI18n } from "../../lib/i18n";
import { errorText } from "../../lib/errors";
import { haptic, useMotion, SPRING } from "../../lib/motion";
import { fmtNum } from "@whsto/i18n";
import { GiftPicker } from "../../components/Gifts";
import { EditPost, RichText, type Post } from "../../components/Post";
import { usePostMenu } from "../../components/PostMenu";
import { Avatar, Empty, ErrorState, Loading, Screen, Verified, useToast } from "../../components/ui";
import { Burst, Pop, Pressy } from "../../components/motion";
import { Icon } from "../../components/Icon";
import { C, FONT, R, S } from "../../lib/theme";
import { ReelStage, webLocked } from "../../components/reels/ReelStage";
import { useReelStickers } from "../../components/reels/Interactive";
import type { ReelEdit } from "../../components/reels/model";
import { pauseAllVideos, registerPlayer } from "../../lib/playback";
import { useTabRefresh } from "../../lib/tabRefresh";
import { PlanBadge } from "../../components/PlanBadge";

type Media = { id: string; kind: string; status: string; urls: Record<string, string>; durationMs?: number | null };
const WHITE = "#FFFFFF";
const shadow = { textShadowColor: "rgba(0,0,0,0.65)", textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 4 } as const;

/** شريط تقدّم رفيع أسفل المقطع (يُحدَّث أربع مرات في الثانية دون إعادة رسم الفيديو) */
function Progress({ player }: { player: VideoPlayer }) {
  const time = useEvent(player, "timeUpdate", { currentTime: player.currentTime, currentLiveTimestamp: null, currentOffsetFromLive: null, bufferedPosition: 0 });
  const d = player.duration || 0;
  const p = d > 0 ? Math.min(1, (time?.currentTime ?? 0) / d) : 0;
  return <View pointerEvents="none" style={{ position: "absolute", start: 0, end: 0, bottom: 0, height: 2, backgroundColor: "rgba(255,255,255,0.25)" }}><View style={{ height: 2, width: `${p * 100}%`, backgroundColor: C.gold }} /></View>;
}

/** خاصية الكتم تُضبط خارج المكوّن: React Compiler يعدّ ما يُمرَّر إلى الخطافات غير قابل للتعديل */
const setMuted = (p: VideoPlayer, v: boolean) => { p.muted = v; };

/** المقطع نفسه: يُحمَّل للعنصر الظاهر والمجاور (تحميل مسبق)، ويعرض الغلاف حتى يجهز، وحالة خطأ مع إعادة المحاولة */
function ReelVideo({ m, playing, muted, active }: { m: Media; playing: boolean; muted: boolean; active: boolean }) {
  const { t } = useI18n();
  const src = abs(m.urls.mp4 ?? m.urls.video) ?? null;
  const player = useVideoPlayer(src, (p) => { p.loop = true; p.muted = muted || webLocked(); p.timeUpdateEventInterval = 0.25; });
  useEffect(() => registerPlayer(player), [player]);
  const st = useEvent(player, "statusChange", { status: player.status });
  useEffect(() => { if (playing) player.play(); else player.pause(); }, [playing, player]);
  useEffect(() => { setMuted(player, muted || webLocked()); }, [muted, player]);
  const status = st?.status ?? player.status;
  const poster = m.urls.poster;
  return (
    <>
      <VideoView player={player} style={StyleSheet.absoluteFill} contentFit="cover" nativeControls={false} />
      {status !== "readyToPlay" && poster && <Image source={{ uri: abs(poster) }} style={StyleSheet.absoluteFill} contentFit="cover" pointerEvents="none" />}
      {active && status === "loading" && <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.center]}><ActivityIndicator color={WHITE} size="large" /></View>}
      {status === "error" && (
        <View style={[StyleSheet.absoluteFill, styles.center, { backgroundColor: "rgba(0,0,0,0.55)", gap: S(1.5) }]}>
          <Text style={[styles.white, shadow]}>{t("errors.media_failed")}</Text>
          <Pressable onPress={() => player.replace(src)} accessibilityRole="button" style={styles.retry}><Icon name="refresh" size={18} color={WHITE} /><Text style={styles.white}>{t("common.retry")}</Text></Pressable>
        </View>
      )}
      {active && <Progress player={player} />}
    </>
  );
}

type ReelProps = {
  post: Post; h: number; active: boolean; near: boolean; muted: boolean; topInset: number;
  onToggleMute: () => void;
  update: (id: string, fn: (p: Post) => Post) => void;
  remove: (id: string) => void;
  hideAuthor: (authorId: string) => void;
};

/** ريل واحد: نقرة للإيقاف/التشغيل، نقرتان للإعجاب، وكل الأزرار تتصل بالخادم فعلياً */
const Reel = memo(function Reel({ post, h, active, near, muted, topInset, onToggleMute, update, remove, hideAuthor }: ReelProps) {
  const { t, locale } = useI18n();
  const { user } = useAuth();
  const toast = useToast();
  const { reduced } = useMotion();
  const realId: string = post.postId ?? post.id;
  const m: Media | undefined = post.media?.find((x: Media) => x.kind === "video") ?? post.media?.[0];
  const a = post.author ?? {};
  const mine = !!user && user.id === a.id;
  const [paused, setPaused] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [gifting, setGifting] = useState(false);
  const [editing, setEditing] = useState(false);
  const [burst, setBurst] = useState(0);
  // العودة إلى ريل سبق إيقافه تشغّله من جديد (كما يتوقع المستخدم عند التمرير)
  const [wasActive, setWasActive] = useState(active);
  if (wasActive !== active) { setWasActive(active); if (active) setPaused(false); else setExpanded(false); }
  const playing = active && !paused;
  const setPost = useCallback((fn: (p: Post) => Post) => update(post.id, fn), [update, post.id]);
  const menu = usePostMenu({ post, setPost, onRemoved: remove, onAuthorHidden: hideAuthor, onEdit: () => setEditing(true) });

  // زمن المشاهدة الفعلي (دون فترات الإيقاف) يُرسل عند مغادرة الريل؛ الحفظ والتنزيل لا يُحتسبان مشاهدة
  const watch = useRef({ ms: 0, at: 0 });
  useEffect(() => {
    if (!playing) return;
    watch.current.at = Date.now();
    return () => { if (watch.current.at) { watch.current.ms += Date.now() - watch.current.at; watch.current.at = 0; } };
  }, [playing]);
  useEffect(() => {
    if (!active) return;
    watch.current = { ms: 0, at: watch.current.at };
    return () => {
      const ms = Math.min(watch.current.ms + (watch.current.at ? Date.now() - watch.current.at : 0), 3_600_000);
      const dur = m?.durationMs ?? 0;
      api(`/posts/${realId}/view`, { body: { watchMs: ms, completed: dur > 0 && ms >= dur * 0.95 } }).catch(() => {});
    };
  }, [active]); // eslint-disable-line react-hooks/exhaustive-deps

  const need = () => { if (!user) { router.push("/login"); return false; } return true; };
  const optimistic = async (patch: (p: Post) => Post, call: () => Promise<unknown>) => {
    if (!need()) return false;
    const prev = post;
    setPost(patch);
    try { await call(); return true; } catch (e) { setPost(() => prev); toast(errorText(e, t)); return false; }
  };
  const liked = !!post.viewer?.reaction;
  const like = (only = false) => {
    if (only && liked) return;
    if (!liked) { setBurst((b) => b + 1); haptic.light(); }
    void optimistic((p) => ({ ...p, viewer: { ...p.viewer, reaction: liked ? null : "like" }, counts: { ...p.counts, likes: Math.max(0, p.counts.likes + (liked ? -1 : 1)) } }),
      () => api(`/posts/${realId}/react`, liked ? { method: "DELETE" } : { body: { type: "like" } }));
  };
  const save = async () => {
    const was = !!post.viewer?.bookmarked;
    if (await optimistic((p) => ({ ...p, viewer: { ...p.viewer, bookmarked: !was }, counts: { ...p.counts, saves: Math.max(0, (p.counts.saves ?? 0) + (was ? -1 : 1)) } }), () => api(`/posts/${realId}/bookmark`, { method: was ? "DELETE" : "POST" }))) {
      haptic.select(); toast(t(was ? "saved.removed" : "saved.savedToast"));
    }
  };
  const repost = async () => {
    const was = !!post.viewer?.reposted;
    if (await optimistic((p) => ({ ...p, viewer: { ...p.viewer, reposted: !was }, counts: { ...p.counts, reposts: Math.max(0, p.counts.reposts + (was ? -1 : 1)) } }), () => api(`/posts/${realId}/repost`, { method: was ? "DELETE" : "POST" }))) {
      haptic.select(); toast(t(was ? "common.done" : "feed.reposted"));
    }
  };
  const follow = async () => {
    if (!need()) return;
    try { const r = await api<{ status: string }>(`/users/${a.id}/follow`, { method: "POST" }); haptic.success(); setPost((p) => ({ ...p, viewer: { ...p.viewer, follow: r.status } })); }
    catch (e) { toast(errorText(e, t)); }
  };

  // القلب الكبير عند النقر المزدوج
  const ho = useSharedValue(0);
  const hs = useSharedValue(0.4);
  const stickerTouch = useRef<() => boolean>(() => false);
  const double = useTapGesture({
    numberOfTaps: 2, maxDelay: 260, runOnJS: true,
    onActivate: () => {
      if (stickerTouch.current()) return;
      if (!user) { router.push("/login"); return; }
      like(true);
      ho.value = withSequence(withTiming(1, { duration: 110 }), withDelay(reduced ? 380 : 480, withTiming(0, { duration: 240 })));
      if (!reduced) { hs.value = 0.4; hs.value = withSpring(1, SPRING.pop); }
    },
  });
  const single = useTapGesture({ numberOfTaps: 1, runOnJS: true, onActivate: () => { if (active && !stickerTouch.current()) { haptic.select(); setPaused((x) => !x); } } });
  const taps = useExclusiveGestures(double, single);
  const heart = useAnimatedStyle(() => ({ opacity: ho.value, transform: [{ scale: reduced ? 1 : hs.value }] }));

  const caption: string = post.body ?? "";
  const longCaption = caption.length > 90 || caption.split("\n").length > 2;
  const sound = post.music?.title ? t("reels.sound", { title: [post.music.title, post.music.artist].filter(Boolean).join(" · ") }) : post.audioTitle ? t("reels.sound", { title: post.audioTitle }) : t("reels.originalSound", { name: a.displayName ?? a.username ?? "" });
  const followState: string | null = post.viewer?.follow ?? null;
  const ready = m && m.status === "ready";
  // الريل المحرَّر (نصوص، ملصقات، فلتر، سرعة، قص، موسيقى): يُعرض بنفس مسرح المحرر
  const edit: ReelEdit | null = post.edit ?? null;
  const musicUrl: string | null = post.music?.url ?? null;
  const advanced = !!edit || !!musicUrl;
  const { width: winW } = useWindowDimensions();
  const stickers = useReelStickers(realId, active, !!edit?.stickers?.some((x) => x.type === "poll" || x.type === "question"));
  useEffect(() => { stickerTouch.current = stickers.recentlyTouched; });

  return (
    <View style={{ height: h, backgroundColor: "#000", overflow: "hidden" }}>
      <GestureDetector gesture={taps}>
        <View style={StyleSheet.absoluteFill} accessible accessibilityRole="button" accessibilityLabel={paused ? t("reels.play") : t("reels.pause")} accessibilityHint={t("reels.hint")}>
          {ready && near && advanced ? <ReelStage src={abs(m!.urls.mp4 ?? m!.urls.video) ?? null} poster={m!.urls.poster} edit={edit} musicUrl={musicUrl ? abs(musicUrl) ?? null : null} playing={playing} muted={muted} active={active} w={winW} h={h} showProgress renderSticker={stickers.render} />
            : ready && near ? <ReelVideo m={m!} playing={playing} muted={muted} active={active} />
            : ready && m!.urls.poster ? <Image source={{ uri: abs(m!.urls.poster) }} style={StyleSheet.absoluteFill} contentFit="cover" />
            : <View style={[StyleSheet.absoluteFill, styles.center]}><Text style={[styles.white, { opacity: 0.8 }]}>{t("feed.processing")}</Text></View>}
          {/* تظليل خفيف أسفل الشاشة لقراءة النص فوق أي فيديو */}
          <View pointerEvents="none" style={{ position: "absolute", start: 0, end: 0, bottom: 0, height: h * 0.4, backgroundColor: "rgba(0,0,0,0.28)" }} />
          {paused && active && <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.center]}><View style={styles.bigPlay}><Icon name="play" size={40} color={WHITE} fill /></View></View>}
          <Animated.View pointerEvents="none" testID="reel-heart" style={[StyleSheet.absoluteFill, styles.center, heart]}><Icon name="heart" size={110} color={WHITE} fill /></Animated.View>
        </View>
      </GestureDetector>

      <Pressable onPress={onToggleMute} accessibilityRole="button" accessibilityLabel={muted ? t("reels.unmute") : t("reels.mute")} hitSlop={8}
        style={[styles.mute, { top: topInset + S(1) }]}>
        <Icon name={muted ? "volume-off" : "volume"} size={20} color={WHITE} />
      </Pressable>

      <View style={styles.overlay} pointerEvents="box-none">
        <View style={{ flex: 1, gap: S(1), minWidth: 0 }} pointerEvents="box-none">
          <View style={{ flexDirection: "row", alignItems: "center", gap: S(1) }}>
            <Pressable onPress={() => a.username && router.push(`/u/${a.username}`)} accessibilityRole="link" accessibilityLabel={a.displayName} style={{ flexDirection: "row", alignItems: "center", gap: S(1), flexShrink: 1 }}>
              <Avatar uri={a.avatarUrl} name={a.displayName} size={38} userId={a.id} />
              <Text style={[styles.name, shadow]} numberOfLines={1}>{a.displayName}</Text>
              <Verified type={a.verifiedType} size={15} />
              <PlanBadge plan={a.planKey} size={15} />
            </Pressable>
            {!mine && a.id && !followState && (
              <Pressy onPress={follow} accessibilityRole="button" accessibilityLabel={`${t("common.follow")} ${a.displayName ?? ""}`} scaleTo={0.9} style={styles.follow}>
                <Text style={styles.followTxt}>{t("common.follow")}</Text>
              </Pressy>
            )}
            {!mine && followState === "pending" && <Text style={[styles.small, shadow]}>{t("common.requested")}</Text>}
          </View>
          {!!caption && (
            <Pressable onPress={() => longCaption && setExpanded((x) => !x)} disabled={!longCaption} accessibilityRole={longCaption ? "button" : undefined}>
              <View style={expanded ? { maxHeight: h * 0.35 } : undefined}>
                <RichText text={expanded || !longCaption ? caption : `${caption.split("\n").slice(0, 2).join("\n").slice(0, 90).trimEnd()}…`} style={[styles.caption, shadow]} linkColor="#C9B8FF" />
              </View>
              {longCaption && <Text style={[styles.more, shadow]}>{expanded ? t("postMenu.less") : t("common.more")}</Text>}
            </Pressable>
          )}
          <PostLinkButton link={post.link} overlay />
          <View style={{ flexDirection: "row", alignItems: "center", gap: S(1.5) }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexShrink: 1 }} accessible accessibilityLabel={sound}>
              <Icon name="music" size={14} color={WHITE} />
              <Text style={[styles.small, shadow]} numberOfLines={1}>{sound}</Text>
            </View>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }} accessible accessibilityLabel={`${fmtNum(post.counts?.views ?? 0, locale)} ${t("feed.views")}`}>
              <Icon name="play" size={12} color={WHITE} fill />
              <Text style={[styles.small, shadow]}>{fmtNum(post.counts?.views ?? 0, locale)}</Text>
            </View>
          </View>
        </View>

        <View style={{ gap: S(1.75), alignItems: "center" }}>
          <Side icon="heart" on={liked} fill={liked} onPress={() => like()} label={t("feed.like")} count={post.counts?.likes} burst={burst} onColor={C.pink} />
          <Side icon="comment" onPress={() => router.push(`/post/${realId}`)} label={t("feed.comment")} count={post.counts?.comments} />
          <Side icon="share" onPress={menu.openShare} label={t("common.share")} count={post.counts?.shares} />
          <Side icon="repost" on={!!post.viewer?.reposted} onPress={repost} label={t("feed.repost")} count={post.counts?.reposts} onColor={C.success} />
          <Side icon="bookmark" on={!!post.viewer?.bookmarked} fill={!!post.viewer?.bookmarked} onPress={save} label={t("feed.save")} onColor={C.gold} />
          {user && !mine && a.id && post.giftable && <Side icon="gift" onPress={() => setGifting(true)} label={t("gifts.send")} onColor={C.gold} />}
          {user && <Side icon="more" onPress={menu.openMenu} label={t("postMenu.options")} />}
        </View>
      </View>
      {menu.node}
      {gifting && a.id && <GiftPicker receiverId={a.id} receiverName={a.displayName} postId={realId} onClose={() => setGifting(false)} />}
      {stickers.sheet}
      {editing && <EditPost post={post} onClose={() => setEditing(false)} onSaved={(p) => { setEditing(false); setPost((x) => ({ ...x, body: p.body, visibility: p.visibility })); toast(t("postMenu.updated")); }} />}
    </View>
  );
});

function Side({ icon, onPress, label, count, on, fill, burst, onColor = C.violet }: { icon: string; onPress: () => void; label: string; count?: number; on?: boolean; fill?: boolean; burst?: number; onColor?: string }) {
  const { locale } = useI18n();
  return (
    <Pressy onPress={onPress} accessibilityRole="button" accessibilityLabel={label} aria-selected={!!on} hitSlop={6} scaleTo={0.85} style={styles.side}>
      <View>
        <Pop active={!!on}><Icon name={icon} size={30} fill={fill} color={on ? onColor : WHITE} /></Pop>
        {burst !== undefined && <Burst trigger={burst} color={C.pink} />}
      </View>
      {count !== undefined && <Text style={[styles.count, shadow]}>{fmtNum(count, locale)}</Text>}
    </Pressy>
  );
}

/** Reels: فيديو عمودي بملء الشاشة، يعمل المقطع الظاهر فقط، والمقطع التالي يُحمَّل مسبقاً */
export default function Reels() {
  const { t, rtl } = useI18n();
  const focused = useIsFocused();
  const tabH = useBottomTabBarHeight();
  const ins = useSafeAreaInsets();
  const { height: winH } = useWindowDimensions();
  const [h, setH] = useState(winH - tabH);
  const [items, setItems] = useState<Post[]>([]);
  const [page, setPage] = useState<number | null>(0);
  const [state, setState] = useState<"loading" | "ready" | "error" | "more">("loading");
  const [error, setError] = useState<unknown>(null);
  const [active, setActive] = useState(0);
  const [muted, setMuted] = useState(false);

  // ‎/reels?start=<id>: فتح ريل بعينه (مشاركة، إشعار، ملف شخصي) ثم متابعة التمرير في باقي الريلز
  const { start } = useLocalSearchParams<{ start?: string }>();
  const load = useCallback(async (p: number) => {
    if (p) setState("more"); // الحالة الابتدائية "loading" أصلاً
    try {
      const [r, first] = await Promise.all([
        api<{ items: Post[]; nextPage: number | null }>("/feed/reels", { query: { page: p } }),
        !p && start ? api<{ post: Post }>(`/posts/${start}`).then((x) => (x.post.type === "reel" ? x.post : null), () => null) : Promise.resolve(null),
      ]);
      setItems((x) => (p ? [...x, ...r.items.filter((i) => !x.some((y) => y.id === i.id))] : first ? [first, ...r.items.filter((i) => (i.postId ?? i.id) !== first.id)] : r.items));
      setPage(r.nextPage); setState("ready");
    } catch (e) { setError(e); setState("error"); }
  }, [start]);
  useEffect(() => { setActive(0); load(0); }, [load]);
  // ضغطتان على زر الريلز: إيقاف المقطع الحالي وصوته، ثم العودة إلى البداية بمقاطع جديدة
  const listRef = useRef<FlatList<Post>>(null);
  const [refreshing, setRefreshing] = useState(false);
  useTabRefresh("reels", async () => {
    if (refreshing || state === "loading") return;
    setRefreshing(true); pauseAllVideos();
    try { listRef.current?.scrollToOffset({ offset: 0, animated: false }); setActive(0); await load(0); } finally { setRefreshing(false); }
  });
  // تعثّر التحميل بسبب الشبكة؟ يُعاد تلقائياً حين يعود الاتصال (من حيث توقف)
  const stalled = state === "error" && isTransientError(error);
  const hasItems = items.length > 0;
  useEffect(() => (stalled ? onReconnected(() => { if (hasItems && page != null) void load(page); else { setState("loading"); void load(0); } }) : undefined), [stalled, hasItems, page, load]);

  // أغلفة المقاطع القادمة تُجلب مسبقاً ليظهر الريل التالي فوراً
  useEffect(() => {
    const next = items.slice(active + 1, active + 4).map((p) => abs(p.media?.[0]?.urls?.poster)).filter((u): u is string => !!u);
    if (next.length) Image.prefetch(next).catch(() => {});
  }, [active, items]);

  const update = useCallback((id: string, fn: (p: Post) => Post) => setItems((xs) => xs.map((x) => (x.id === id ? fn(x) : x))), []);
  const remove = useCallback((id: string) => setItems((xs) => xs.filter((x) => x.id !== id)), []);
  const hideAuthor = useCallback((aid: string) => setItems((xs) => xs.filter((x) => x.author?.id !== aid)), []);
  const toggleMute = useCallback(() => setMuted((m) => !m), []);
  // مرجع ثابت مطلوب لـ FlatList (لا يُسمح بتغيير onViewableItemsChanged بعد التركيب)
  const onViewable = useCallback(({ viewableItems }: { viewableItems: ListViewToken[] }) => { const v = viewableItems[0]; if (v?.index != null) setActive(v.index); }, []);

  if (state === "loading") return <Screen><Loading /></Screen>;
  if (state === "error" && !items.length) return <Screen><ErrorState error={error} onRetry={() => load(0)} /></Screen>;
  if (!items.length) return <Screen><Empty icon="reels" title={t("feed.emptyDiscover")} /></Screen>;
  return (
    <View style={{ flex: 1, backgroundColor: "#000", direction: rtl ? "rtl" : "ltr" }} onLayout={(e) => setH(e.nativeEvent.layout.height)}>
      {refreshing && <View pointerEvents="none" style={{ position: "absolute", top: ins.top + 56, alignSelf: "center", zIndex: 5, backgroundColor: "rgba(0,0,0,.55)", borderRadius: 20, padding: 8 }} testID="reels-refreshing"><ActivityIndicator color="#fff" /></View>}
      <FlatList
        ref={listRef}
        data={items}
        keyExtractor={(p) => p.id}
        pagingEnabled
        showsVerticalScrollIndicator={false}
        getItemLayout={(_, i) => ({ length: h, offset: h * i, index: i })}
        onViewableItemsChanged={onViewable}
        viewabilityConfig={{ itemVisiblePercentThreshold: 80 }}
        onEndReached={() => { if (page != null && state === "ready") load(page); }}
        onEndReachedThreshold={2}
        windowSize={3}
        initialNumToRender={1}
        maxToRenderPerBatch={2}
        removeClippedSubviews
        renderItem={({ item, index }) => (
          <Reel post={item} h={h} active={index === active && focused} near={Math.abs(index - active) <= 1} muted={muted} topInset={ins.top}
            onToggleMute={toggleMute} update={update} remove={remove} hideAuthor={hideAuthor} />
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  center: { alignItems: "center", justifyContent: "center" },
  white: { color: WHITE, fontFamily: FONT.semibold, fontSize: 14 },
  retry: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: S(2), minHeight: 44, borderRadius: R.pill, backgroundColor: "rgba(255,255,255,0.18)" },
  bigPlay: { width: 84, height: 84, borderRadius: 42, backgroundColor: "rgba(0,0,0,0.45)", alignItems: "center", justifyContent: "center", paddingStart: 6 },
  mute: { position: "absolute", end: S(2), width: 40, height: 40, borderRadius: 20, backgroundColor: "rgba(0,0,0,0.4)", alignItems: "center", justifyContent: "center" },
  overlay: { position: "absolute", bottom: S(2.5), start: S(2), end: S(1.5), flexDirection: "row", alignItems: "flex-end", gap: S(2) },
  name: { color: WHITE, fontFamily: FONT.bold, fontSize: 15, flexShrink: 1 },
  follow: { paddingHorizontal: S(1.5), height: 30, borderRadius: R.pill, borderWidth: 1.5, borderColor: WHITE, alignItems: "center", justifyContent: "center" },
  followTxt: { color: WHITE, fontFamily: FONT.semibold, fontSize: 13 },
  caption: { color: WHITE, fontSize: 14, lineHeight: 20 },
  more: { color: "#E5DCFF", fontFamily: FONT.semibold, fontSize: 13, marginTop: 2 },
  small: { color: WHITE, fontSize: 12.5, fontFamily: FONT.medium, flexShrink: 1 },
  side: { alignItems: "center", gap: 2, minWidth: 48, minHeight: 48 },
  count: { color: WHITE, fontFamily: FONT.semibold, fontSize: 12.5 },
});
