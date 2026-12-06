import { useState } from "react";
import { FlatList, Pressable, View, useWindowDimensions } from "react-native";
import { Image } from "expo-image";
import { router } from "expo-router";
import { api, abs } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useI18n } from "../lib/i18n";
import { errorText } from "../lib/errors";
import { useAsync } from "../lib/useAsync";
import { fmtNum } from "@whsto/i18n";
import { Avatar, Button, Empty, ErrorState, Loading, Row, Txt, Verified, useToast } from "./ui";
import { Icon } from "./Icon";
import type { Post } from "./Post";
import { C, R, S } from "../lib/theme";

type P = Record<string, any>;

function Stat({ n, label }: { n: number; label: string }) {
  const { locale } = useI18n();
  return <View style={{ alignItems: "center", flex: 1 }}><Txt variant="title" style={{ textAlign: "center" }}>{fmtNum(n, locale)}</Txt><Txt variant="faint" style={{ textAlign: "center" }}>{label}</Txt></View>;
}

/** ملف شخصي: رأس + شبكة منشورات حقيقية من /users/:id/posts */
export function ProfileView({ username, header }: { username: string; header?: React.ReactNode }) {
  const { t } = useI18n();
  const { user } = useAuth();
  const toast = useToast();
  const { width } = useWindowDimensions();
  const cell = (Math.min(width, 640) - 4) / 3;
  const s = useAsync(() => api<{ profile: P }>(`/users/${username}`), [username]);
  const p = s.data?.profile;
  const posts = useAsync(() => (p?.id && p.canSeeContent ? api<{ items: Post[] }>(`/users/${p.id}/posts`) : Promise.resolve({ items: [] as Post[] })), [p?.id, p?.canSeeContent]);
  const [busy, setBusy] = useState(false);
  const act = async (fn: () => Promise<unknown>) => { setBusy(true); try { await fn(); await s.reload(); } catch (e) { toast(errorText(e, t)); } finally { setBusy(false); } };
  const message = () => act(async () => { const r = await api<{ conversation: { id: string } }>("/conversations", { body: { type: "direct", userIds: [p!.id] } }); router.push(`/chat/${r.conversation.id}`); });

  if (s.loading && !p) return <Loading />;
  if (s.error || !p) return <ErrorState error={s.error} onRetry={s.reload} />;
  const self = p.isSelf || p.id === user?.id;
  const head = (
    <View style={{ padding: S(2), gap: S(2) }}>
      {header}
      <Row gap={2}>
        <Avatar uri={p.avatarUrl} name={p.displayName} size={84} />
        <Row style={{ flex: 1 }} gap={0}>
          <Stat n={p.postCount} label={t("profile.posts")} />
          <Stat n={p.followerCount} label={t("profile.followers")} />
          <Stat n={p.followingCount} label={t("profile.following")} />
        </Row>
      </Row>
      <View style={{ gap: 4 }}>
        <Row gap={0.5}><Txt variant="title">{p.displayName}</Txt><Verified type={p.verifiedType} /></Row>
        <Txt variant="muted">@{p.username} · {t("profile.level")} {p.level}</Txt>
        {!!p.bio && <Txt>{p.bio}</Txt>}
        {!!p.website && <Txt style={{ color: C.blue }}>{p.website}</Txt>}
      </View>
      {self ? (
        <Row>
          <Button small kind="ghost" title={t("profile.editProfile")} onPress={() => router.push("/edit-profile")} style={{ flex: 1 }} />
          <Button small kind="ghost" icon="settings" title={t("nav.settings")} onPress={() => router.push("/settings")} style={{ flex: 1 }} />
        </Row>
      ) : p.blockedByYou ? (
        <Button small kind="ghost" title={t("common.unblock")} loading={busy} onPress={() => act(() => api(`/users/${p.id}/block`, { method: "DELETE" }))} />
      ) : (
        <View style={{ gap: S(1) }}>
          <Row>
            <Button small kind={p.following || p.followRequested ? "ghost" : "primary"} loading={busy} style={{ flex: 1 }}
              title={p.following ? t("common.following") : p.followRequested ? t("common.requested") : t("common.follow")}
              onPress={() => act(() => api(`/users/${p.id}/follow`, { method: p.following || p.followRequested ? "DELETE" : "POST" }))} />
            <Button small kind="ghost" title={t("profile.message")} style={{ flex: 1 }} onPress={message} />
          </Row>
          <Row>
            {p.friendStatus === "none" && <Button small kind="ghost" title={t("profile.addFriend")} style={{ flex: 1 }} onPress={() => act(() => api(`/friends/${p.id}/request`, { method: "POST" }))} />}
            {p.friendStatus === "request_received" && <Button small kind="blue" title={t("games.accept")} style={{ flex: 1 }} onPress={() => act(() => api(`/friends/${p.id}/accept`, { method: "POST" }))} />}
            {p.friendStatus === "request_sent" && <Txt variant="muted" style={{ flex: 1 }}>{t("profile.friendRequested")}</Txt>}
            {p.friendStatus === "friends" && <Txt variant="muted" style={{ flex: 1, color: C.success }}>{t("profile.friends")}</Txt>}
            <Button small kind="plain" title={t("common.block")} onPress={() => act(() => api(`/users/${p.id}/block`, { method: "POST" }))} />
            <Button small kind="plain" title={t("common.report")} onPress={() => act(() => api("/reports", { body: { targetType: "user", targetId: p.id, reason: "other" } }))} />
          </Row>
        </View>
      )}
    </View>
  );
  if (!p.canSeeContent) return <View style={{ flex: 1 }}>{head}<Empty icon="lock" title={t("profile.privateAccount")} sub={t("profile.privateSub")} /></View>;
  return (
    <FlatList
      data={posts.data?.items ?? []}
      keyExtractor={(x) => x.id}
      numColumns={3}
      ListHeaderComponent={<>{head}</>}
      columnWrapperStyle={{ gap: 2 }}
      contentContainerStyle={{ gap: 2, flexGrow: 1 }}
      onRefresh={() => { s.reload(); posts.reload(); }}
      refreshing={false}
      ListEmptyComponent={posts.loading ? <Loading /> : posts.error ? <ErrorState error={posts.error} onRetry={posts.reload} /> : <Empty icon="image" title={t("profile.noPosts")} />}
      renderItem={({ item }) => {
        const m = item.media?.[0];
        const thumb = m?.urls?.poster ?? m?.urls?.sm ?? m?.urls?.md;
        return (
          <Pressable onPress={() => router.push(`/post/${item.postId ?? item.id}`)} accessibilityRole="button" accessibilityLabel={item.body?.slice(0, 60) || t("profile.posts")}
            style={{ width: cell, height: cell, backgroundColor: C.surface, borderRadius: R.sm, overflow: "hidden", justifyContent: "center", padding: thumb ? 0 : S(1) }}>
            {thumb ? <Image source={{ uri: abs(thumb) }} style={{ width: "100%", height: "100%" }} contentFit="cover" /> : <Txt variant="small" numberOfLines={5}>{item.body || item.poll?.question || ""}</Txt>}
            {m?.kind === "video" && <View style={{ position: "absolute", top: 6, end: 6 }}><Icon name="reels" size={16} /></View>}
          </Pressable>
        );
      }}
    />
  );
}
