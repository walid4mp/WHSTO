import { memo, useEffect, useState } from "react";
import { Pressable, Share, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { Image } from "expo-image";
import { useVideoPlayer, VideoView } from "expo-video";
import { router } from "expo-router";
import { api, abs } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useI18n } from "../lib/i18n";
import { errorText } from "../lib/errors";
import { WEB_URL } from "../lib/config";
import { confirmAction } from "../lib/confirm";
import { fmtNum, timeAgo } from "@whsto/i18n";
import { C, R, S } from "../lib/theme";
import { Avatar, Row, Txt, Verified, useToast } from "./ui";
import { Icon } from "./Icon";

export type Post = Record<string, any>;
type MediaItem = { id: string; kind: string; status: string; urls: Record<string, string>; width?: number | null; height?: number | null; alt?: string | null };

/** الوسوم والإشارات قابلة للضغط (بدون أي HTML) */
export function RichText({ text }: { text: string }) {
  const parts = text.split(/((?:^|\s)[#@][\p{L}\p{N}_.]+)/u);
  return (
    <Txt>
      {parts.map((p, i) => {
        const m = p.match(/^(\s?)([#@])([\p{L}\p{N}_.]+)$/u);
        if (!m) return <Text key={i}>{p}</Text>;
        return <Text key={i}>{m[1]}<Text style={{ color: C.blue }} onPress={() => (m[2] === "@" ? router.push(`/u/${m[3]}`) : router.push({ pathname: "/search", params: { q: `#${m[3]}` } }))}>{m[2]}{m[3]}</Text></Text>;
      })}
    </Txt>
  );
}

export function VideoBlock({ m, height, autoPlay = false, loop = false, contentFit = "contain" }: { m: MediaItem; height: number; autoPlay?: boolean; loop?: boolean; contentFit?: "contain" | "cover" }) {
  const player = useVideoPlayer(abs(m.urls.mp4 ?? m.urls.video) ?? null, (p) => { p.loop = loop; if (autoPlay) p.play(); });
  useEffect(() => { if (autoPlay) player.play(); else player.pause(); }, [autoPlay, player]);
  return <VideoView player={player} style={{ width: "100%", height, backgroundColor: "#000" }} contentFit={contentFit} nativeControls={!autoPlay} />;
}

function Media({ media }: { media: MediaItem[] }) {
  const { t } = useI18n();
  const { width } = useWindowDimensions();
  const w = Math.min(width, 640) - S(4);
  if (!media?.length) return null;
  return (
    <View style={{ gap: S(1) }}>
      {media.slice(0, 4).map((m) => {
        if (m.status !== "ready") return <View key={m.id} style={[styles.mediaBox, { height: 160 }]}><Txt variant="muted">{t("feed.processing")}</Txt></View>;
        const ratio = m.width && m.height ? Math.min(Math.max(m.height / m.width, 0.5), 1.25) : 1;
        if (m.kind === "video") return <View key={m.id} style={styles.mediaBox}><VideoBlock m={m} height={w * ratio} /></View>;
        return <Image key={m.id} source={{ uri: abs(m.urls.md ?? m.urls.lg ?? Object.values(m.urls)[0]) }} style={[styles.mediaBox, { height: w * ratio }]} contentFit="cover" accessibilityLabel={m.alt ?? ""} transition={150} />;
      })}
    </View>
  );
}

function Poll({ post, onChange }: { post: Post; onChange: (p: Post) => void }) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const poll = post.poll;
  const total = poll.options.reduce((s: number, o: any) => s + o.votes, 0);
  const voted = poll.myVotes.length > 0;
  const closed = new Date(poll.closesAt) < new Date();
  const vote = async (id: string) => {
    try {
      await api(`/posts/${post.id}/poll/vote`, { body: { optionIds: [id] } });
      onChange({ ...post, poll: { ...poll, myVotes: [id], options: poll.options.map((o: any) => (o.id === id ? { ...o, votes: o.votes + 1 } : o)) } });
    } catch (e) { toast(errorText(e, t)); }
  };
  return (
    <View style={{ gap: S(1) }}>
      <Txt variant="bold">{poll.question}</Txt>
      {poll.options.map((o: any) => {
        const pct = total ? Math.round((o.votes / total) * 100) : 0;
        const show = voted || closed;
        return (
          <Pressable key={o.id} disabled={show} onPress={() => vote(o.id)} accessibilityRole="button" accessibilityState={{ selected: poll.myVotes.includes(o.id) }} style={styles.pollOpt}>
            {show && <View style={[StyleSheet.absoluteFill, { width: `${pct}%`, backgroundColor: C.purple + "55", borderRadius: R.sm }]} />}
            <Txt style={{ flex: 1 }}>{o.text}{poll.myVotes.includes(o.id) ? " ✓" : ""}</Txt>
            {show && <Txt variant="muted">{pct}%</Txt>}
          </Pressable>
        );
      })}
      <Txt variant="faint">{fmtNum(total, locale)} {t("feed.votes")}</Txt>
    </View>
  );
}

function Action({ icon, count, on, onPress, label, fill }: { icon: string; count?: number; on?: boolean; onPress?: () => void; label: string; fill?: boolean }) {
  const { locale } = useI18n();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected: !!on }} hitSlop={6} style={styles.act}>
      <Icon name={icon} size={20} color={on ? C.purple : C.muted} fill={fill} />
      {count !== undefined && <Text style={{ color: on ? C.purple : C.muted, fontSize: 13 }}>{fmtNum(count, locale)}</Text>}
    </Pressable>
  );
}

function PostCardInner({ post: initial, onRemoved }: { post: Post; onRemoved?: (id: string) => void }) {
  const { t } = useI18n();
  const { user } = useAuth();
  const toast = useToast();
  const [post, setPost] = useState<Post>(initial);
  const [prevInitial, setPrevInitial] = useState(initial);
  if (prevInitial !== initial) { setPrevInitial(initial); setPost(initial); }
  const realId: string = post.postId ?? post.id;
  const optimistic = async (patch: Post, call: () => Promise<unknown>) => {
    if (!user) { router.push("/login"); return; }
    const prev = post; setPost({ ...post, ...patch });
    try { await call(); } catch (e) { setPost(prev); toast(errorText(e, t)); }
  };
  const liked = !!post.viewer?.reaction;
  const like = () => optimistic({ viewer: { ...post.viewer, reaction: liked ? null : "like" }, counts: { ...post.counts, likes: post.counts.likes + (liked ? -1 : 1) } }, () => api(`/posts/${realId}/react`, liked ? { method: "DELETE" } : { body: { type: "like" } }));
  const save = () => optimistic({ viewer: { ...post.viewer, bookmarked: !post.viewer?.bookmarked } }, () => api(`/posts/${realId}/bookmark`, { method: post.viewer?.bookmarked ? "DELETE" : "POST" }));
  const repost = () => optimistic({ viewer: { ...post.viewer, reposted: !post.viewer?.reposted }, counts: { ...post.counts, reposts: post.counts.reposts + (post.viewer?.reposted ? -1 : 1) } }, () => api(`/posts/${realId}/repost`, { method: post.viewer?.reposted ? "DELETE" : "POST" }));
  const share = async () => {
    try { const r = await Share.share({ message: `${WEB_URL}/post/${realId}` }); if (r.action === Share.sharedAction) api(`/posts/${realId}/share`, { method: "POST" }).catch(() => {}); } catch { /* أُلغيت */ }
  };
  const a = post.author ?? {};
  const sp = post.sponsored as { campaignId: string } | undefined;
  return (
    <View style={styles.post}>
      {post.type === "repost" && post.repostOf && <Txt variant="faint">↻ {a.displayName}</Txt>}
      <Row>
        <Pressable onPress={() => a.username && router.push(`/u/${a.username}`)} accessibilityRole="link" accessibilityLabel={a.displayName}><Avatar uri={a.avatarUrl} name={a.displayName ?? post.advertiser} size={44} /></Pressable>
        <Pressable style={{ flex: 1 }} onPress={() => router.push(`/post/${realId}`)}>
          <Row gap={0.5}><Txt variant="bold" numberOfLines={1} style={{ flexShrink: 1 }}>{a.displayName ?? post.advertiser}</Txt><Verified type={a.verifiedType} /></Row>
          <Txt variant="faint">{sp ? t("feed.sponsored") : `${a.username ? `@${a.username} · ` : ""}${timeAgo(post.publishedAt ?? post.createdAt, t)}`}</Txt>
        </Pressable>
        {user?.id === a.id && <Action icon="x" label={t("feed.deletePost")} onPress={async () => { if (!(await confirmAction(t("feed.deletePost"), post.body?.slice(0, 80) ?? "", t("common.delete"), t("common.cancel")))) return; try { await api(`/posts/${realId}`, { method: "DELETE" }); toast(t("feed.deleted")); onRemoved?.(post.id); } catch (e) { toast(errorText(e, t)); } }} />}
      </Row>
      {post.headline && <Txt variant="bold">{post.headline}</Txt>}
      {post.body ? <RichText text={post.body} /> : null}
      {post.poll && <Poll post={post} onChange={setPost} />}
      <Media media={post.media} />
      {post.counts && (
        <Row style={{ justifyContent: "space-between" }}>
          <Action icon="heart" count={post.counts.likes} on={liked} fill={liked} onPress={like} label={t("feed.like")} />
          <Action icon="comment" count={post.counts.comments} onPress={() => router.push(`/post/${realId}`)} label={t("feed.comment")} />
          <Action icon="repost" count={post.counts.reposts} on={post.viewer?.reposted} onPress={repost} label={t("feed.repost")} />
          <Action icon="eye" count={post.counts.views} label={t("feed.views")} />
          <Action icon="bookmark" on={post.viewer?.bookmarked} fill={post.viewer?.bookmarked} onPress={save} label={t("feed.save")} />
          <Action icon="share" onPress={share} label={t("common.share")} />
        </Row>
      )}
    </View>
  );
}
export const PostCard = memo(PostCardInner);

const styles = StyleSheet.create({
  post: { backgroundColor: C.surface, borderRadius: R.lg, padding: S(2), gap: S(1.5), borderWidth: 1, borderColor: C.border },
  mediaBox: { width: "100%", borderRadius: R.md, overflow: "hidden", backgroundColor: C.surface2, alignItems: "center", justifyContent: "center" },
  pollOpt: { minHeight: 44, borderRadius: R.sm, borderWidth: 1, borderColor: C.border, paddingHorizontal: S(1.5), flexDirection: "row", alignItems: "center", overflow: "hidden" },
  act: { flexDirection: "row", alignItems: "center", gap: 4, minHeight: 44, minWidth: 44, justifyContent: "center" },
});
