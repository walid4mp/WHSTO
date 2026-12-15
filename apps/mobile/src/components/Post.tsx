import { memo, useEffect, useState } from "react";
import * as Clipboard from "expo-clipboard";
import { Modal, Pressable, Share, StyleSheet, Text, TextInput, View, useWindowDimensions } from "react-native";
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
import { C, FONT, R, S, glow } from "../lib/theme";
import { ActionSheet, Avatar, Button, Chip, Row, Txt, Verified, useToast, type SheetAction } from "./ui";
import { Icon } from "./Icon";
import { Appear, Burst, DoubleTapLike, Pop, Pressy } from "./motion";
import { haptic } from "../lib/motion";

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
        return <Text key={i}>{m[1]}<Text style={{ color: C.blue }} onPress={() => (m[2] === "@" ? router.push(`/u/${m[3]}`) : router.push(`/tag/${encodeURIComponent(m[3])}`))}>{m[2]}{m[3]}</Text></Text>;
      })}
    </Txt>
  );
}

export function VideoBlock({ m, height, autoPlay = false, loop = false, contentFit = "contain" }: { m: MediaItem; height: number; autoPlay?: boolean; loop?: boolean; contentFit?: "contain" | "cover" }) {
  const player = useVideoPlayer(abs(m.urls.mp4 ?? m.urls.video) ?? null, (p) => { p.loop = loop; if (autoPlay) p.play(); });
  useEffect(() => { if (autoPlay) player.play(); else player.pause(); }, [autoPlay, player]);
  return <VideoView player={player} style={{ width: "100%", height, backgroundColor: "#000" }} contentFit={contentFit} nativeControls={!autoPlay} />;
}

function Media({ media, onDoubleTap }: { media: MediaItem[]; onDoubleTap?: () => void }) {
  const styles = useStyles();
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
        const img = <Image key={m.id} source={{ uri: abs(m.urls.md ?? m.urls.lg ?? Object.values(m.urls)[0]) }} style={[styles.mediaBox, { height: w * ratio }]} contentFit="cover" accessibilityLabel={m.alt ?? ""} transition={150} />;
        // النقر المزدوج على الصورة يُعجب بالمنشور (ولا يلغي إعجاباً موجوداً)
        return onDoubleTap ? <DoubleTapLike key={m.id} onDoubleTap={onDoubleTap}>{img}</DoubleTapLike> : img;
      })}
    </View>
  );
}

function Poll({ post, onChange }: { post: Post; onChange: (p: Post) => void }) {
  const styles = useStyles();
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

function Action({ icon, count, on, onPress, onLongPress, label, fill, emoji, burst }: { icon: string; count?: number; on?: boolean; onPress?: () => void; onLongPress?: () => void; label: string; fill?: boolean; emoji?: string; burst?: number }) {
  const styles = useStyles();
  const { locale } = useI18n();
  const body = (
    <>
      <View>
        <Pop active={!!on}>
          {emoji ? <Text style={{ fontSize: 19 }}>{emoji}</Text> : <Icon name={icon} size={20} color={on ? C.violet : C.muted} fill={fill} />}
        </Pop>
        {burst !== undefined && <Burst trigger={burst} color={C.pink} />}
      </View>
      {count !== undefined && <Text style={{ color: on ? C.violet : C.muted, fontSize: 13, fontFamily: FONT.medium }}>{fmtNum(count, locale)}</Text>}
    </>
  );
  // عدّاد للعرض فقط (المشاهدات) لا يتصرف كزر
  if (!onPress && !onLongPress) return <View accessible accessibilityLabel={`${label} ${count ?? ""}`} style={styles.act}>{body}</View>;
  return (
    <Pressy onPress={onPress} onLongPress={onLongPress} delayLongPress={300} accessibilityRole="button" accessibilityLabel={label} aria-selected={!!on} hitSlop={6} style={styles.act} scaleTo={0.86}>
      {body}
    </Pressy>
  );
}

/** نافذة تعديل المنشور: النص والجمهور — PATCH /posts/:id (للمؤلف فقط على الخادم) */
function EditPost({ post, onClose, onSaved }: { post: Post; onClose: () => void; onSaved: (p: Post) => void }) {
  const { t, rtl } = useI18n();
  const [body, setBody] = useState<string>(post.body ?? "");
  const [visibility, setVisibility] = useState<string>(post.visibility ?? "public");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const save = async () => {
    setBusy(true); setErr(null);
    try { const r = await api<{ post: Post }>(`/posts/${post.postId ?? post.id}`, { method: "PATCH", body: { body, visibility } }); onSaved(r.post); }
    catch (e) { setErr(errorText(e, t)); } finally { setBusy(false); }
  };
  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={{ flex: 1, backgroundColor: C.overlay }} onPress={onClose} />
      <View style={{ backgroundColor: C.surface, borderTopLeftRadius: R.xl, borderTopRightRadius: R.xl, padding: S(2), gap: S(1.5), direction: rtl ? "rtl" : "ltr", borderWidth: 1, borderColor: C.border }}>
        <Txt variant="title">{t("postMenu.edit")}</Txt>
        <TextInput value={body} onChangeText={setBody} multiline maxLength={5000} autoFocus accessibilityLabel={t("postMenu.edit")}
          style={{ minHeight: 120, maxHeight: 260, borderRadius: R.md, borderWidth: 1, borderColor: C.border, backgroundColor: C.surface2, color: C.text, padding: S(1.5), fontFamily: FONT.regular, fontSize: 16, textAlign: rtl ? "right" : "left", textAlignVertical: "top" }} />
        <Txt variant="label">{t("postMenu.audience")}</Txt>
        <Row gap={1} style={{ flexWrap: "wrap" }}>
          {(["public", "followers", "friends", "private"] as const).map((v) => <Chip key={v} label={t(`feed.${v}`)} active={visibility === v} onPress={() => setVisibility(v)} />)}
        </Row>
        {err && <Txt style={{ color: C.danger }}>{err}</Txt>}
        <Row gap={1}>
          <Button kind="ghost" title={t("common.cancel")} onPress={onClose} style={{ flex: 1 }} />
          <Button title={t("common.save")} loading={busy} disabled={busy} onPress={save} style={{ flex: 1 }} />
        </Row>
      </View>
    </Modal>
  );
}

function PostCardInner({ post: initial, onRemoved }: { post: Post; onRemoved?: (id: string) => void }) {
  const styles = useStyles();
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
  const [menu, setMenu] = useState<null | "main" | "report">(null);
  const [picker, setPicker] = useState(false);
  const [editing, setEditing] = useState(false);
  const reaction: string | null = post.viewer?.reaction ?? null;
  const liked = !!reaction;
  const react = (type: string | null) => {
    setPicker(false);
    const delta = (type ? 1 : 0) - (liked ? 1 : 0);
    return optimistic({ viewer: { ...post.viewer, reaction: type }, counts: { ...post.counts, likes: post.counts.likes + delta } }, () => api(`/posts/${realId}/react`, type ? { body: { type } } : { method: "DELETE" }));
  };
  const [burst, setBurst] = useState(0);
  const like = () => { if (!liked) { setBurst((b) => b + 1); haptic.light(); } return react(liked ? null : "like"); };
  const likeFromMedia = () => { if (!liked) { setBurst((b) => b + 1); react("like"); } };
  const save = () => optimistic({ viewer: { ...post.viewer, bookmarked: !post.viewer?.bookmarked } }, () => api(`/posts/${realId}/bookmark`, { method: post.viewer?.bookmarked ? "DELETE" : "POST" }));
  const repost = () => optimistic({ viewer: { ...post.viewer, reposted: !post.viewer?.reposted }, counts: { ...post.counts, reposts: post.counts.reposts + (post.viewer?.reposted ? -1 : 1) } }, () => api(`/posts/${realId}/repost`, { method: post.viewer?.reposted ? "DELETE" : "POST" }));
  const share = async () => {
    try { const r = await Share.share({ message: `${WEB_URL}/post/${realId}` }); if (r.action === Share.sharedAction) api(`/posts/${realId}/share`, { method: "POST" }).catch(() => {}); } catch { /* أُلغيت */ }
  };
  const a = post.author ?? {};
  const sp = post.sponsored as { campaignId: string } | undefined;
  const mine = !!user && user.id === a.id;
  const remove = async () => {
    if (!(await confirmAction(t("feed.deletePost"), post.body?.slice(0, 80) ?? "", t("common.delete"), t("common.cancel")))) return;
    try { await api(`/posts/${realId}`, { method: "DELETE" }); toast(t("feed.deleted")); onRemoved?.(post.id); } catch (e) { toast(errorText(e, t)); }
  };
  const report = async (reason: string) => {
    setMenu(null);
    try { await api("/reports", { body: { targetType: "post", targetId: realId, reason } }); toast(t("report.sent")); } catch (e) { toast(errorText(e, t)); }
  };
  const mainActions: SheetAction[] = [
    ...(mine && post.type !== "repost" ? [{ label: t("postMenu.edit"), icon: "edit", onPress: () => { setMenu(null); setEditing(true); } }] : []),
    { label: t("postMenu.copyLink"), icon: "link", onPress: async () => { setMenu(null); await Clipboard.setStringAsync(`${WEB_URL}/post/${realId}`); toast(t("postMenu.linkCopied")); } },
    ...(!mine && !sp ? [
      { label: t("feed.notInterested"), icon: "eye", onPress: async () => { setMenu(null); try { await api(`/posts/${realId}/not-interested`, { method: "POST" }); onRemoved?.(post.id); } catch (e) { toast(errorText(e, t)); } } },
      { label: t("common.report"), icon: "flag", destructive: true, onPress: () => setMenu("report") },
    ] : []),
    ...(mine ? [{ label: t("feed.deletePost"), icon: "trash", destructive: true, onPress: () => { setMenu(null); remove(); } }] : []),
  ];
  const currentEmoji = REACTIONS.find((r) => r.type === reaction)?.emoji;
  return (
    <View style={styles.post}>
      {post.type === "repost" && post.repostOf && <Txt variant="faint">↻ {a.displayName}</Txt>}
      <Row>
        <Pressable onPress={() => a.username && router.push(`/u/${a.username}`)} accessibilityRole="link" accessibilityLabel={a.displayName}><Avatar uri={a.avatarUrl} name={a.displayName ?? post.advertiser} size={44} /></Pressable>
        <Pressable style={{ flex: 1 }} onPress={() => router.push(`/post/${realId}`)}>
          <Row gap={0.5}><Txt variant="bold" numberOfLines={1} style={{ flexShrink: 1 }}>{a.displayName ?? post.advertiser}</Txt><Verified type={a.verifiedType} /></Row>
          <Txt variant="faint">{sp ? t("feed.sponsored") : `${a.username ? `\u2068@${a.username}\u2069 · ` : ""}${timeAgo(post.publishedAt ?? post.createdAt, t)}`}</Txt>
        </Pressable>
        {user && <Action icon="more" label={t("postMenu.options")} onPress={() => setMenu("main")} />}
      </Row>
      {post.headline && <Txt variant="bold">{post.headline}</Txt>}
      {post.body ? <RichText text={post.body} /> : null}
      {post.poll && <Poll post={post} onChange={setPost} />}
      <Media media={post.media} onDoubleTap={post.counts && user ? likeFromMedia : undefined} />
      {post.counts && (
        <Row style={{ justifyContent: "space-between" }}>
          <Action icon="heart" emoji={reaction && reaction !== "like" ? currentEmoji : undefined} count={post.counts.likes} on={liked} fill={liked} onPress={like} onLongPress={() => { haptic.select(); setPicker(true); }} label={t("feed.like")} burst={burst} />
          <Action icon="comment" count={post.counts.comments} onPress={() => router.push(`/post/${realId}`)} label={t("feed.comment")} />
          <Action icon="repost" count={post.counts.reposts} on={post.viewer?.reposted} onPress={repost} label={t("feed.repost")} />
          <Action icon="eye" count={post.counts.views} label={t("feed.views")} />
          <Action icon="bookmark" on={post.viewer?.bookmarked} fill={post.viewer?.bookmarked} onPress={save} label={t("feed.save")} />
          <Action icon="share" onPress={share} label={t("common.share")} />
        </Row>
      )}
      {picker && (
        <Appear kind="zoom" style={{ position: "absolute", bottom: 56, start: S(1) }}>
          <View style={{ flexDirection: "row", gap: 4, backgroundColor: C.surface2, borderRadius: R.pill, paddingHorizontal: S(1), paddingVertical: 6, borderWidth: 1, borderColor: C.border, ...glow(C.purple, 16, 0.35) }}>
            {REACTIONS.map((r, i) => (
              <Appear key={r.type} index={i} kind="zoom">
                <Pressy onPress={() => { if (r.type !== reaction) setBurst((b) => b + 1); haptic.select(); react(r.type); }} accessibilityRole="button" accessibilityLabel={r.type} hitSlop={4} scaleTo={0.8}>
                  <View style={{ padding: 2, transform: [{ scale: reaction === r.type ? 1.25 : 1 }] }}><Text style={{ fontSize: 26 }}>{r.emoji}</Text></View>
                </Pressy>
              </Appear>
            ))}
            <Pressable onPress={() => setPicker(false)} accessibilityRole="button" accessibilityLabel={t("common.close")} style={{ justifyContent: "center", paddingHorizontal: 4 }}><Icon name="x" size={16} color={C.muted} /></Pressable>
          </View>
        </Appear>
      )}
      <ActionSheet visible={menu === "main"} onClose={() => setMenu(null)} title={t("postMenu.options")} actions={mainActions} />
      <ActionSheet visible={menu === "report"} onClose={() => setMenu(null)} title={t("report.title")} actions={REPORT_REASONS.map((r) => ({ label: t(`report.reasons.${r}`), onPress: () => report(r) }))} />
      {editing && <EditPost post={post} onClose={() => setEditing(false)} onSaved={(p) => { setEditing(false); setPost({ ...post, body: p.body, visibility: p.visibility }); toast(t("postMenu.updated")); }} />}
    </View>
  );
}
export const PostCard = memo(PostCardInner);

const makeStyles = () => StyleSheet.create({
  post: { backgroundColor: C.surface, borderRadius: R.lg, padding: S(2), gap: S(1.5), borderWidth: 1, borderColor: C.border, ...glow(C.purple, 14, 0.12) },
  mediaBox: { width: "100%", borderRadius: R.md, overflow: "hidden", backgroundColor: C.surface2, alignItems: "center", justifyContent: "center" },
  pollOpt: { minHeight: 44, borderRadius: R.sm, borderWidth: 1, borderColor: C.border, paddingHorizontal: S(1.5), flexDirection: "row", alignItems: "center", overflow: "hidden" },
  act: { flexDirection: "row", alignItems: "center", gap: 4, minHeight: 44, minWidth: 44, justifyContent: "center" },
});
/** الأنماط تُبنى من لوحة الألوان الحالية وتُعاد عند تبديل الوضع الفاتح/الداكن */
let styles = makeStyles();
let stylesFor = C.bg;
function useStyles() { if (stylesFor !== C.bg) { styles = makeStyles(); stylesFor = C.bg; } return styles; }

export const REACTIONS: { type: string; emoji: string }[] = [
  { type: "like", emoji: "👍" }, { type: "love", emoji: "❤️" }, { type: "haha", emoji: "😂" }, { type: "wow", emoji: "😮" },
  { type: "sad", emoji: "😢" }, { type: "angry", emoji: "😡" }, { type: "fire", emoji: "🔥" }, { type: "clap", emoji: "👏" },
];
const REPORT_REASONS = ["spam", "harassment", "hate", "violence", "nudity", "self_harm", "misinformation", "scam", "impersonation", "minor_safety", "ip_violation", "other"] as const;
