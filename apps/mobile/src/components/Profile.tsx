import { useState, type ReactNode } from "react";
import { Share, View, useWindowDimensions } from "react-native";
import Animated, { Extrapolation, interpolate, useAnimatedScrollHandler, useAnimatedStyle, useSharedValue } from "react-native-reanimated";
import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import { router, useIsFocused } from "expo-router";
import { api, abs } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useI18n } from "../lib/i18n";
import { errorText } from "../lib/errors";
import { useAsync } from "../lib/useAsync";
import { confirmAction } from "../lib/confirm";
import { WEB_URL } from "../lib/config";
import { fmtNum } from "@whsto/i18n";
import { ActionSheet, Avatar, Button, Empty, ErrorState, IconButton, Loading, Row, Tabs, Txt, Verified, VipBadge, useToast, type SheetAction } from "./ui";
import { Icon } from "./Icon";
import { Appear, Aurora, Pressy } from "./motion";
import { useMotion } from "../lib/motion";
import type { Post } from "./Post";
import { C, FONT, G, R, S, glow } from "../lib/theme";

type P = Record<string, any>;
type Tab = "all" | "media" | "reel" | "text";
const REPORT_REASONS = ["spam", "harassment", "impersonation", "hate", "scam", "minor_safety", "other"] as const;
const COVER_H = 170;

function Stat({ n, label }: { n: number; label: string }) {
  const { locale } = useI18n();
  return <View style={{ alignItems: "center", flex: 1 }}><Txt style={{ textAlign: "center", fontFamily: FONT.bold, fontSize: 18, color: C.text }}>{fmtNum(n, locale)}</Txt><Txt variant="faint" style={{ textAlign: "center" }}>{label}</Txt></View>;
}

/** ملف شخصي: غلاف + صورة متداخلة + إحصاءات + تبويبات من /users/:id/posts?type= */
export function ProfileView({ username, header }: { username: string; header?: ReactNode }) {
  const { t, rtl } = useI18n();
  const { user } = useAuth();
  const toast = useToast();
  const { width } = useWindowDimensions();
  const cell = (Math.min(width, 640) - 4) / 3;
  const [tab, setTab] = useState<Tab>("all");
  const [menu, setMenu] = useState<null | "main" | "report">(null);
  const s = useAsync(() => api<{ profile: P }>(`/users/${username}`), [username]);
  const p = s.data?.profile;
  const posts = useAsync(() => (p?.id && p.canSeeContent ? api<{ items: Post[] }>(`/users/${p.id}/posts`, { query: { type: tab } }) : Promise.resolve({ items: [] as Post[] })), [p?.id, p?.canSeeContent, tab]);
  const [busy, setBusy] = useState(false);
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
  if (s.error || !p) return <ErrorState error={s.error} onRetry={s.reload} />;
  const self = p.isSelf || p.id === user?.id;
  const menuActions: SheetAction[] = [
    { label: t("profile.share"), icon: "share", onPress: share },
    ...(!self ? [
      p.blockedByYou
        ? { label: t("common.unblock"), icon: "block", onPress: () => act(() => api(`/users/${p.id}/block`, { method: "DELETE" })) }
        : { label: t("common.block"), icon: "block", destructive: true, onPress: async () => { if (await confirmAction(t("common.block"), `@${p.username}`, t("common.block"), t("common.cancel"))) act(() => api(`/users/${p.id}/block`, { method: "POST" })); } },
      { label: t("common.report"), icon: "flag", destructive: true, onPress: () => setTimeout(() => setMenu("report"), 0) },
    ] : []),
  ];

  const head = (
    <View>
      {/* الغلاف: صورة المستخدم أو تدرّج الهوية */}
      <View style={{ height: COVER_H, backgroundColor: C.surface2, overflow: "hidden" }}>
        <Animated.View testID="profile-cover" style={[{ flex: 1 }, coverStyle]}>
          {p.coverUrl && failedCover !== p.coverUrl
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
            <View style={{ borderRadius: 60, padding: 3, backgroundColor: C.bg, ...glow(p.isVip ? C.gold : C.purple, 18, 0.5) }}>
              <Avatar uri={p.avatarUrl} name={p.displayName} size={96} ring={p.isVip ? "vip" : undefined} online={p.online === true} />
            </View>
          </Appear>
          {self && <Button small kind="secondary" icon="edit" title={t("profile.editProfile")} onPress={() => router.push("/edit-profile")} />}
        </Row>
        <Appear index={1} style={{ gap: 4 }}>
          <Row gap={0.75} style={{ flexWrap: "wrap" }}>
            <Txt variant="h2" style={{ fontSize: 22 }}>{p.displayName}</Txt>
            <Verified type={p.verifiedType} size={18} />
            {p.isVip && <VipBadge />}
          </Row>
          <Txt variant="muted"><Txt variant="muted">{"⁨@"}{p.username}{"⁩"}</Txt> · {t("profile.level")} {p.level}</Txt>
          {!!p.bio && <Txt>{p.bio}</Txt>}
          {!!p.website && <Txt style={{ color: C.blue }}>{String(p.website).replace(/^https?:\/\//, "")}</Txt>}
        </Appear>
        <Appear index={2}>
        <Row style={{ backgroundColor: C.surface, borderRadius: R.lg, paddingVertical: S(1.5), borderWidth: 1, borderColor: C.border }} gap={0}>
          <Stat n={p.postCount} label={t("profile.posts")} />
          <View style={{ width: 1, alignSelf: "stretch", backgroundColor: C.border }} />
          <Stat n={p.followerCount} label={t("profile.followers")} />
          <View style={{ width: 1, alignSelf: "stretch", backgroundColor: C.border }} />
          <Stat n={p.followingCount} label={t("profile.following")} />
        </Row>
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
            </Row>
            {p.friendStatus === "none" && <Button small kind="ghost" icon="users" title={t("profile.addFriend")} onPress={() => act(() => api(`/friends/${p.id}/request`, { method: "POST" }))} />}
            {p.friendStatus === "request_received" && <Button small kind="blue" title={t("games.accept")} onPress={() => act(() => api(`/friends/${p.id}/accept`, { method: "POST" }))} />}
            {p.friendStatus === "request_sent" && <Txt variant="muted">{t("profile.friendRequested")}</Txt>}
            {p.friendStatus === "friends" && <Txt variant="muted" style={{ color: C.success }}>{t("profile.friends")}</Txt>}
          </View>
        )}
        {p.canSeeContent && <View style={{ marginHorizontal: -S(2) }}><Tabs value={tab} onChange={setTab} items={[{ key: "all", label: t("profile.tabAll") }, { key: "media", label: t("profile.tabMedia"), icon: "image" }, { key: "reel", label: t("profile.tabReels"), icon: "reels" }, { key: "text", label: t("profile.tabText"), icon: "text" }]} /></View>}
      </View>
      <ActionSheet visible={menu === "main"} onClose={() => setMenu(null)} title={t("profile.options")} actions={menuActions} />
      <ActionSheet visible={menu === "report"} onClose={() => setMenu(null)} title={t("report.title")} actions={REPORT_REASONS.map((r) => ({ label: t(`report.reasons.${r}`), onPress: () => act(() => api("/reports", { body: { targetType: "user", targetId: p.id, reason: r } }), t("report.sent")) }))} />
    </View>
  );
  if (!p.canSeeContent) return <View style={{ flex: 1 }}>{head}<Empty icon="lock" title={t("profile.privateAccount")} sub={t("profile.privateSub")} /></View>;
  return (
    <Animated.FlatList
      onScroll={onScroll}
      scrollEventThrottle={16}
      data={posts.data?.items ?? []}
      keyExtractor={(x) => x.id}
      numColumns={3}
      ListHeaderComponent={head}
      columnWrapperStyle={{ gap: 2 }}
      contentContainerStyle={{ gap: 2, flexGrow: 1, paddingBottom: S(2) }}
      onRefresh={() => { s.reload(); posts.reload(); }}
      refreshing={false}
      ListEmptyComponent={posts.loading ? <Loading /> : posts.error ? <ErrorState error={posts.error} onRetry={posts.reload} /> : <Empty icon="image" title={t("profile.noPosts")} />}
      renderItem={({ item, index }) => {
        const m = item.media?.[0];
        const thumb = m?.urls?.poster ?? m?.urls?.sm ?? m?.urls?.md;
        return (
          <Appear index={index} kind="zoom">
          <Pressy onPress={() => router.push(`/post/${item.postId ?? item.id}`)} accessibilityRole="button" accessibilityLabel={item.body?.slice(0, 60) || t("profile.posts")} scaleTo={0.95}
            style={{ width: cell, height: cell, backgroundColor: C.surface, borderRadius: R.sm, overflow: "hidden", justifyContent: "center", padding: thumb ? 0 : S(1), borderWidth: thumb ? 0 : 1, borderColor: C.border }}>
            {thumb ? <Image source={{ uri: abs(thumb) }} style={{ width: "100%", height: "100%" }} contentFit="cover" /> : <Txt variant="small" numberOfLines={5}>{item.body || item.poll?.question || ""}</Txt>}
            {m?.kind === "video" && <View style={{ position: "absolute", top: 6, end: 6 }}><Icon name="reels" size={16} color="#fff" /></View>}
            {(item.media?.length ?? 0) > 1 && <View style={{ position: "absolute", top: 6, start: 6 }}><Icon name="layers" size={16} color="#fff" /></View>}
          </Pressy>
          </Appear>
        );
      }}
    />
  );
}
