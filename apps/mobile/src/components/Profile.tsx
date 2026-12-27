import { MuteSheet, ReportFlow } from "./Safety";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Pressable, Share, View, useWindowDimensions } from "react-native";
import Animated, { Extrapolation, interpolate, useAnimatedScrollHandler, useAnimatedStyle, useSharedValue } from "react-native-reanimated";
import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import { router, useIsFocused } from "expo-router";
import { api, abs, ApiError } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useI18n } from "../lib/i18n";
import { errorText } from "../lib/errors";
import { useAsync } from "../lib/useAsync";
import { useTabRefresh } from "../lib/tabRefresh";
import { AboutSheet, VisitorsSheet } from "./AboutAccount";
import { confirmAction } from "../lib/confirm";
import { WEB_URL } from "../lib/config";
import { fmtDate, fmtNum, shopLink } from "@whsto/i18n";
import { txt, typeOf, useVerificationTypes } from "../lib/verification";
import { HighlightsRow } from "./stories/Highlights";
import { GiftPicker } from "./Gifts";
import { AccountState } from "./Identity";
import { ActionSheet, Avatar, Button, Empty, ErrorState, IconButton, Loading, Row, Sheet, Tabs, Txt, Verified, VipBadge, useToast, type SheetAction } from "./ui";
import { Icon } from "./Icon";
import { Appear, Aurora, Pressy } from "./motion";
import { useMotion } from "../lib/motion";
import { AnimatedAvatar, ProfileBackground } from "./ProfileDecor";
import type { Post } from "./Post";
import { isPureRepost } from "./PostMenu";
import { C, FONT, G, R, S, glow } from "../lib/theme";
import { PlanBadge } from "./PlanBadge";
import { ProfileShops } from "./Shop";

type P = Record<string, any>;
type Tab = "all" | "media" | "reel" | "text" | "reposts";
const COVER_H = 170;

function Stat({ n, label }: { n: number; label: string }) {
  const { locale } = useI18n();
  return <View style={{ alignItems: "center", flex: 1 }}><Txt style={{ textAlign: "center", fontFamily: FONT.bold, fontSize: 18, color: C.text }}>{fmtNum(n, locale)}</Txt><Txt variant="faint" style={{ textAlign: "center" }}>{label}</Txt></View>;
}

/** ملف شخصي: غلاف + صورة متداخلة + إحصاءات + تبويبات من /users/:id/posts?type= */
export function ProfileView({ username, header, tabRoute }: { username: string; header?: ReactNode; tabRoute?: string }) {
  const { t, rtl, locale } = useI18n();
  const { user } = useAuth();
  const toast = useToast();
  const { width } = useWindowDimensions();
  const cell = (Math.min(width, 640) - 4) / 3;
  const [tab, setTab] = useState<Tab>("all");
  const [menu, setMenu] = useState<null | "main" | "report" | "mute">(null);
  const [sheet, setSheet] = useState<null | "about" | "visitors">(null);
  const s = useAsync(() => api<{ profile: P }>(`/users/${username}`), [username]);
  const p = s.data?.profile;
  // منشورات التبويب بصفحات متتالية؛ المثبّتة (حتى 3) تأتي مع الصفحة الأولى من «الكل» وتُعرض أولاً
  const [posts, setPosts] = useState<{ items: Post[]; pinned: Post[]; cursor: string | null; state: "loading" | "ready" | "error" | "more"; error?: unknown }>({ items: [], pinned: [], cursor: null, state: "loading" });
  const loadPosts = useCallback(async (cursor: string | null, soft = false) => {
    if (!p?.id || !p.canSeeContent) { setPosts({ items: [], pinned: [], cursor: null, state: "ready" }); return; }
    if (!soft) setPosts((x) => ({ ...x, state: cursor ? "more" : "loading", ...(cursor ? {} : { items: [], pinned: [] }) }));
    try {
      const r = await api<{ items: Post[]; nextCursor: string | null; pinned?: Post[] }>(`/users/${p.id}/posts`, { query: { type: tab, cursor: cursor ?? undefined } });
      setPosts((x) => ({ items: cursor ? [...x.items, ...r.items.filter((i) => !x.items.some((y) => y.id === i.id))] : r.items, pinned: cursor ? x.pinned : r.pinned ?? [], cursor: r.nextCursor, state: "ready" }));
    } catch (e) { setPosts((x) => ({ ...x, state: "error", error: e })); }
  }, [p?.id, p?.canSeeContent, tab]);
  useEffect(() => { void loadPosts(null); }, [loadPosts]);
  // ضغطتان على زر «حسابي»: العودة إلى الأعلى وتحديث البيانات والإحصائيات والمنشورات دون تفريغ الشاشة
  const listRef = useRef<{ scrollToOffset: (o: { offset: number; animated: boolean }) => void } | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const refreshAll = async () => {
    setRefreshing(true);
    try { await Promise.all([s.reload(), loadPosts(null, true)]); } finally { setRefreshing(false); }
  };
  useTabRefresh(tabRoute, async () => { if (refreshing) return; listRef.current?.scrollToOffset({ offset: 0, animated: true }); await refreshAll(); });
  const removeItem = (id: string) => setPosts((x) => ({ ...x, items: x.items.filter((i) => i.id !== id) }));
  const [busy, setBusy] = useState(false);
  const [vInfo, setVInfo] = useState(false);
  useVerificationTypes();
  const [giftOpen, setGiftOpen] = useState(false);
  // إن تعذّر تحميل صورة الغلاف نعرض تدرّج الهوية بدل مساحة رمادية فارغة
  const [failedCover, setFailedCover] = useState<string | null>(null);
  // عمق الغلاف (Parallax): يتحرك الغلاف بنصف سرعة التمرير ويتكبّر عند السحب للأسفل؛ يتوقف عند تقليل الحركة
  const { reduced } = useMotion();
  const focused = useIsFocused();
  const scrollY = useSharedValue(0);
  const onScroll = useAnimatedScrollHandler((e) => { scrollY.value = e.contentOffset.y; });
  const coverStyle = useAnimatedStyle(() => (reduced ? {} : {
    transform: [
      { translateY: interpolate(scrollY.value, [-120, 0, COVER_H], [-60, 0, COVER_H * 0.45], Extrapolation.CLAMP) },
      { scale: interpolate(scrollY.value, [-120, 0], [1.3, 1], Extrapolation.CLAMP) },
    ],
  }));
  const act = async (fn: () => Promise<unknown>, done?: string) => { setBusy(true); try { await fn(); await s.reload(); if (done) toast(done); } catch (e) { toast(errorText(e, t)); } finally { setBusy(false); } };
  const message = () => act(async () => { const r = await api<{ conversation: { id: string } }>("/conversations", { body: { type: "direct", userIds: [p!.id] } }); router.push(`/chat/${r.conversation.id}`); });
  const share = () => Share.share({ message: `${WEB_URL}/u/${p!.username}` }).catch(() => {});

  if (s.loading && !p) return <Loading />;
  // حساب غير موجود/محظور/حجبك صاحبه: 404 مقصود للخصوصية، يظهر بصورة «غير متاح»
  if (s.error instanceof ApiError && s.error.status === 404) return <AccountState state="blocked" action={<Button small kind="ghost" title={t("common.back")} onPress={() => router.back()} />} />;
  if (s.error || !p) return <ErrorState error={s.error} onRetry={s.reload} />;
  const self = p.isSelf || p.id === user?.id;
  const menuActions: SheetAction[] = [
    { label: t("about.title"), icon: "info", onPress: () => setTimeout(() => setSheet("about"), 0) },
    ...(self ? [{ label: t("about.visitors"), icon: "eye", onPress: () => setTimeout(() => setSheet("visitors"), 0) }] : []),
    ...(self ? [{ label: t("profile.saved"), icon: "bookmark", onPress: () => router.push("/saved") }, { label: t("stories.archive"), icon: "clock", onPress: () => router.push("/stories/archive") }] : []),
    { label: t("profile.share"), icon: "share", onPress: share },
    ...(!self ? [
      p.blockedByYou
        ? { label: t("common.unblock"), icon: "block", onPress: () => act(() => api(`/users/${p.id}/block`, { method: "DELETE" })) }
        : { label: t("common.block"), icon: "block", destructive: true, onPress: async () => { if (await confirmAction(t("common.block"), `@${p.username}`, t("common.block"), t("common.cancel"))) act(() => api(`/users/${p.id}/block`, { method: "POST" })); } },
      { label: p.restrictedByYou ? t("safety.unrestrict", { name: p.displayName }) : t("safety.restrict", { name: p.displayName }), icon: "shield", onPress: async () => {
        if (p.restrictedByYou || await confirmAction(t("safety.restrict", { name: p.displayName }), t("safety.restrictHint"), t("safety.restrict", { name: "" }).trim(), t("common.cancel"))) act(() => api(`/users/${p.id}/restrict`, { method: p.restrictedByYou ? "DELETE" : "POST" }), t(p.restrictedByYou ? "safety.unrestricted" : "safety.restricted"));
      } },
      { label: p.mutedByYou ? t("safety.unmute") : t("safety.mute", { name: p.displayName }), icon: "volume-off", onPress: () => setTimeout(() => setMenu("mute"), 0) },
      { label: t("common.report"), icon: "flag", destructive: true, onPress: () => setTimeout(() => setMenu("report"), 0) },
    ] : []),
  ];

  const vtP = typeOf(p.verifiedType);
  const frameT = vtP?.benefits.avatarFrame ? vtP : null;
  const head = (
    <View>
      {/* الغلاف: صورة المستخدم أو تدرّج الهوية */}
      <View style={{ height: COVER_H, backgroundColor: C.surface2, overflow: "hidden" }}>
        <Animated.View testID="profile-cover" style={[{ flex: 1 }, coverStyle]}>
          {p.profileBg ? <ProfileBackground bg={p.profileBg} running={focused} /> : p.coverUrl && failedCover !== p.coverUrl
            ? <Image source={{ uri: abs(p.coverUrl) }} style={{ width: "100%", height: "100%" }} contentFit="cover" accessibilityLabel={t("profile.cover")} onError={() => setFailedCover(p.coverUrl ?? null)} />
            : <LinearGradient colors={G.brand} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ flex: 1 }}><Aurora running={focused} colors={["#FFFFFF", C.violet, C.gold]} intensity={0.7} /></LinearGradient>}
        </Animated.View>
        <LinearGradient colors={["transparent", C.bg]} style={{ position: "absolute", start: 0, end: 0, bottom: 0, height: 70 }} />
        <Row style={{ position: "absolute", top: S(1), start: S(1), end: S(1), justifyContent: "space-between", direction: rtl ? "rtl" : "ltr" }}>
          <View>{header}</View>
          <IconButton name="more" filled label={t("profile.options")} onPress={() => setMenu("main")} />
        </Row>
      </View>
      <View style={{ paddingHorizontal: S(2), gap: S(1.5), marginTop: -48 }}>
        <Row style={{ alignItems: "flex-end", justifyContent: "space-between" }}>
          <Appear kind="zoom">
            <View testID="profile-avatar-frame" {...({ dataSet: { frame: frameT?.key ?? "" } } as object)} style={{ borderRadius: 60, padding: 3, backgroundColor: frameT ? frameT.color : C.bg, ...glow(frameT ? frameT.color : p.isVip ? C.gold : C.purple, 18, frameT ? 0.7 : 0.5) }}>
              {p.avatarAnimUrl ? <AnimatedAvatar anim={p.avatarAnimUrl} still={p.avatarUrl} size={96} running={focused} /> : <Avatar uri={p.avatarUrl} name={p.displayName} size={96} ring={p.isVip ? "vip" : undefined} online={p.online === true} userId={p.id} />}
            </View>
          </Appear>
          {self && <Button small kind="secondary" icon="edit" title={t("profile.editProfile")} onPress={() => router.push("/edit-profile")} />}
        </Row>
        <Appear index={1} style={{ gap: 4 }}>
          <Row gap={0.75} style={{ flexWrap: "wrap" }}>
            <Txt variant="h2" style={{ fontSize: 22 }}>{p.displayName}</Txt>
            {!!p.verifiedType && <Pressy onPress={() => setVInfo(true)} accessibilityRole="button" accessibilityLabel={t("verif.details")} testID="verified-open"><Verified type={p.verifiedType} size={20} /></Pressy>}<PlanBadge plan={p.plan} size={20} />
            {p.isVip && <VipBadge />}
          </Row>
          <Txt variant="muted"><Txt variant="muted">{"⁨@"}{p.username}{"⁩"}</Txt> · {t("profile.level")} {p.level}</Txt>
          {!!p.bio && <Txt>{p.bio}</Txt>}
          {!!p.location && <Txt variant="muted" testID="profile-location">📍 {p.location}</Txt>}
          {!!p.website && <Txt style={{ color: C.blue }}>{String(p.website).replace(/^https?:\/\//, "")}</Txt>}
        </Appear>
        <ProfileShops userId={p.id} />
        <Appear index={2}>
        <Row style={{ backgroundColor: C.surface, borderRadius: R.lg, paddingVertical: S(1.5), borderWidth: 1, borderColor: C.border }} gap={0}>
          <Stat n={p.postCount} label={t("profile.posts")} />
          <View style={{ width: 1, alignSelf: "stretch", backgroundColor: C.border }} />
          <Stat n={p.followerCount} label={t("profile.followers")} />
          <View style={{ width: 1, alignSelf: "stretch", backgroundColor: C.border }} />
          <Stat n={p.followingCount} label={t("profile.following")} />
          {typeof p.profileViews === "number" && <><View style={{ width: 1, alignSelf: "stretch", backgroundColor: C.border }} /><Pressable testID="profile-views" style={{ flex: 1 }} disabled={!self} onPress={() => setSheet("visitors")} accessibilityRole={self ? "button" : undefined}><Stat n={p.profileViews} label={t("profile.views")} /></Pressable></>}
        </Row>
        {p.statsAdjusted && <Txt variant="faint" style={{ marginTop: S(0.5), textAlign: "center" }} testID="stats-adjusted">ⓘ {t("profile.statsAdjusted")}</Txt>}
        </Appear>
        {self ? (
          <Row>
            <Button small kind="secondary" icon="share" title={t("profile.share")} onPress={share} style={{ flex: 1 }} />
            <Button small kind="secondary" icon="settings" title={t("nav.settings")} onPress={() => router.push("/settings")} style={{ flex: 1 }} />
          </Row>
        ) : p.blockedByYou ? (
          <Button small kind="secondary" title={t("common.unblock")} loading={busy} onPress={() => act(() => api(`/users/${p.id}/block`, { method: "DELETE" }))} />
        ) : (
          <View style={{ gap: S(1) }}>
            <Row>
              <Button small kind={p.following || p.followRequested ? "secondary" : "primary"} loading={busy} style={{ flex: 1 }}
                title={p.following ? t("common.following") : p.followRequested ? t("common.requested") : t("common.follow")}
                onPress={() => act(() => api(`/users/${p.id}/follow`, { method: p.following || p.followRequested ? "DELETE" : "POST" }))} />
              <Button small kind="secondary" icon="chat" title={t("profile.message")} style={{ flex: 1 }} onPress={message} />
              {user && <Button testID="profile-gift" small kind="secondary" icon="gift" title={t("gifts.send")} accessibilityLabel={t("gifts.send")} onPress={() => setGiftOpen(true)} />}
            </Row>
            {p.friendStatus === "none" && <Button small kind="ghost" icon="users" title={t("profile.addFriend")} onPress={() => act(() => api(`/friends/${p.id}/request`, { method: "POST" }))} />}
            {p.friendStatus === "request_received" && <Button small kind="blue" title={t("games.accept")} onPress={() => act(() => api(`/friends/${p.id}/accept`, { method: "POST" }))} />}
            {p.friendStatus === "request_sent" && <Txt variant="muted">{t("profile.friendRequested")}</Txt>}
            {p.friendStatus === "friends" && <Txt variant="muted" style={{ color: C.success }}>{t("profile.friends")}</Txt>}
          </View>
        )}
        {p.canSeeContent && <View style={{ marginHorizontal: -S(2) }}><HighlightsRow author={{ id: p.id, username: p.username, displayName: p.displayName, avatarUrl: p.avatarUrl ?? null, verifiedType: p.verifiedType }} isSelf={self} /></View>}
        {p.canSeeContent && <View style={{ marginHorizontal: -S(2) }}><Tabs scroll value={tab} onChange={setTab} items={[{ key: "all", label: t("profile.tabAll") }, { key: "media", label: t("profile.tabMedia"), icon: "image" }, { key: "reel", label: t("profile.tabReels"), icon: "reels" }, { key: "reposts", label: t("profile.tabReposts"), icon: "repost" }, { key: "text", label: t("profile.tabText"), icon: "text" }]} /></View>}
      </View>
      {vInfo && !!p.verifiedType && (
        <Sheet title={t("verif.details")} onClose={() => setVInfo(false)}>
          <View testID="verified-info" style={{ alignItems: "center", gap: S(1), paddingBottom: S(2) }}>
            <Verified type={p.verifiedType} size={56} />
            <Txt variant="title">{p.displayName}</Txt>
            <View style={{ backgroundColor: `${vtP?.color ?? C.blue}22`, borderRadius: R.pill, paddingHorizontal: 12, paddingVertical: 4 }}><Txt style={{ color: vtP?.color ?? C.blue, fontFamily: FONT.bold }}>{vtP ? txt(vtP.name, locale) : p.verifiedType}</Txt></View>
            {!!vtP && <Txt variant="muted" style={{ textAlign: "center" }}>{txt(vtP.description, locale)}</Txt>}
            {!!p.verifiedAt && <Txt testID="verified-since">{t("verif.since", { date: fmtDate(p.verifiedAt, locale) })}</Txt>}
            {!!p.verifiedUntil && <Txt variant="muted" testID="verified-until">{t("verif.until", { date: fmtDate(p.verifiedUntil, locale) })}</Txt>}
            <Txt variant="muted" style={{ textAlign: "center", fontSize: 12 }}>{t("verif.notPaid")}</Txt>
          </View>
        </Sheet>
      )}
      {giftOpen && <GiftPicker receiverId={p.id} receiverName={p.displayName} onClose={() => setGiftOpen(false)} />}
      <ActionSheet visible={menu === "main"} onClose={() => setMenu(null)} title={t("profile.options")} actions={menuActions} />
      {sheet === "about" && <AboutSheet username={p.username} onClose={() => setSheet(null)} />}
      {sheet === "visitors" && <VisitorsSheet onClose={() => setSheet(null)} />}
      <ReportFlow visible={menu === "report"} targetType="user" targetId={p.id} aspects onClose={() => setMenu(null)} />
      <MuteSheet visible={menu === "mute"} userId={p.id} name={p.displayName} current={p.mutedByYou ?? null} onClose={() => setMenu(null)} onDone={() => { void s.reload(); }} />
    </View>
  );
  if (!p.canSeeContent) return <View style={{ flex: 1 }}>{head}<AccountState state="private" compact /></View>;
  const data = tab === "all" ? [...posts.pinned, ...posts.items] : posts.items;
  const pinnedIds = new Set(posts.pinned.map((x) => x.id));
  const removeRepost = async (item: Post) => {
    if (!(await confirmAction(t("postMenu.removeRepost"), t("postMenu.origUnavailable"), t("common.delete"), t("common.cancel")))) return;
    try { await api(`/posts/${item.id}`, { method: "DELETE" }); removeItem(item.id); } catch (e) { toast(errorText(e, t)); }
  };
  return (
    <Animated.FlatList
      onScroll={onScroll}
      scrollEventThrottle={16}
      data={data}
      keyExtractor={(x) => x.id}
      numColumns={3}
      ListHeaderComponent={head}
      columnWrapperStyle={{ gap: 2 }}
      contentContainerStyle={{ gap: 2, flexGrow: 1, paddingBottom: S(2) }}
      ref={listRef as never}
      onRefresh={() => { void refreshAll(); }}
      refreshing={refreshing}
      onEndReachedThreshold={0.5}
      onEndReached={() => { if (posts.cursor && posts.state === "ready") void loadPosts(posts.cursor); }}
      ListFooterComponent={posts.state === "more" ? <View style={{ height: 64 }}><Loading label=" " /></View> : undefined}
      ListEmptyComponent={posts.state === "loading" ? <Loading /> : posts.state === "error" ? <ErrorState error={posts.error} onRetry={() => loadPosts(null)} /> : <Empty icon={tab === "reposts" ? "repost" : "image"} title={t("profile.noPosts")} />}
      renderItem={({ item, index }) => {
        // إعادة النشر تعرض المنشور الأصلي (صورته وصاحبه) مع علامة إعادة النشر، ولا تنسخ محتواه كأنه للمستخدم
        const repost = isPureRepost(item);
        const src: Post = repost ? item.repostOf : item;
        if (repost && src.unavailable) {
          return (
            <Pressy onPress={() => (self ? removeRepost(item) : undefined)} disabled={!self} accessibilityRole="button" accessibilityLabel={t("postMenu.origUnavailable")}
              style={{ width: cell, height: cell, backgroundColor: C.surface, borderRadius: R.sm, alignItems: "center", justifyContent: "center", padding: S(1), gap: 4, borderWidth: 1, borderColor: C.border }}>
              <Icon name="repost" size={18} color={C.faint} />
              <Txt variant="faint" numberOfLines={3} style={{ textAlign: "center" }}>{t("postMenu.origUnavailable")}</Txt>
            </Pressy>
          );
        }
        const m = src.media?.[0];
        const thumb = m?.urls?.poster ?? m?.urls?.sm ?? m?.urls?.md;
        return (
          <Appear index={index} kind="zoom">
          <Pressy onPress={() => router.push(`/post/${src.postId ?? src.id}`)} accessibilityRole="button" accessibilityLabel={`${repost ? t("feed.repost") + ": " : ""}${src.body?.slice(0, 60) || t("profile.posts")}`} scaleTo={0.95}
            style={{ width: cell, height: cell, backgroundColor: C.surface, borderRadius: R.sm, overflow: "hidden", justifyContent: "center", padding: thumb ? 0 : S(1), borderWidth: thumb ? 0 : 1, borderColor: C.border }}>
            {thumb ? <Image source={{ uri: abs(thumb) }} style={{ width: "100%", height: "100%" }} contentFit="cover" /> : <Txt variant="small" numberOfLines={5}>{(src.body && (shopLink(src.body)?.text ?? src.body)) || src.poll?.question || ""}</Txt>}
            {m?.kind === "video" && <View style={{ position: "absolute", top: 6, end: 6 }}><Icon name="reels" size={16} color="#fff" /></View>}
            {(src.media?.length ?? 0) > 1 && <View style={{ position: "absolute", top: 6, start: 6 }}><Icon name="layers" size={16} color="#fff" /></View>}
            {repost && <View style={{ position: "absolute", bottom: 6, start: 6, flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: "rgba(0,0,0,0.55)", borderRadius: R.pill, paddingHorizontal: 6, paddingVertical: 2 }}><Icon name="repost" size={12} color="#fff" /><Txt variant="faint" numberOfLines={1} style={{ color: "#fff", maxWidth: cell - 40 }}>{src.author?.displayName}</Txt></View>}
            {pinnedIds.has(item.id) && <View accessible accessibilityLabel={t("postMenu.pinned")} style={{ position: "absolute", bottom: 6, end: 6, backgroundColor: "rgba(0,0,0,0.55)", borderRadius: 12, padding: 4 }}><Icon name="pin" size={13} color={C.gold} /></View>}
          </Pressy>
          </Appear>
        );
      }}
    />
  );
}
