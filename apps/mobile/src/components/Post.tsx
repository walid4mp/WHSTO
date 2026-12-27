import { memo, useEffect, useState } from "react";
import { PostLinkButton } from "./PostLink";
import { WithProduct } from "./Shop";
import { GiftPicker } from "./Gifts";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions, type LayoutChangeEvent, type StyleProp, type TextStyle } from "react-native";
import { Image } from "expo-image";
import { useVideoPlayer, VideoView } from "expo-video";
import { router } from "expo-router";
import { api, abs } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useI18n } from "../lib/i18n";
import { errorText } from "../lib/errors";
import { fmtNum, timeAgo } from "@whsto/i18n";
import { C, FONT, R, S, glow } from "../lib/theme";
import { Avatar, Button, Chip, Row, Sheet, SwitchRow, Txt, Verified, useToast } from "./ui";
import { Icon } from "./Icon";
import { Appear, Burst, DoubleTapLike, Pop, Pressy } from "./motion";
import { haptic } from "../lib/motion";
import { registerPlayer, useFeedPlay, usePlaybackHeld, usePostSlot, useVideoMuted } from "../lib/playback";
import { hasSavableMedia, isPureRepost, usePostMenu } from "./PostMenu";
import { PlanBadge } from "./PlanBadge";

export type Post = Record<string, any>;
type MediaItem = { id: string; kind: string; status: string; urls: Record<string, string>; width?: number | null; height?: number | null; alt?: string | null };

/** الوسوم والإشارات قابلة للضغط (بدون أي HTML) */
export function RichText({ text, style, linkColor = C.blue }: { text: string; style?: StyleProp<TextStyle>; linkColor?: string }) {
  const parts = text.split(/((?:^|\s)[#@][\p{L}\p{N}_.]+)/u);
  return (
    <Txt style={style}>
      {parts.map((p, i) => {
        const m = p.match(/^(\s?)([#@])([\p{L}\p{N}_.]+)$/u);
        if (!m) return <Text key={i}>{p}</Text>;
        return <Text key={i}>{m[1]}<Text style={{ color: linkColor }} onPress={() => (m[2] === "@" ? router.push(`/u/${m[3]}`) : router.push(`/tag/${encodeURIComponent(m[3])}`))}>{m[2]}{m[3]}</Text></Text>;
      })}
    </Txt>
  );
}

/** مشغّل مقطع واحد مسجَّل لدى مدير التشغيل: يتوقف تلقائياً حين يبدأ غيره، ويعرض خطأ مع إعادة محاولة */
function PlayerVideo({ src, height, play, loop, contentFit, controls, feed }: { src: string | null; height: number; play: boolean; loop: boolean; contentFit: "contain" | "cover"; controls: boolean; feed: boolean }) {
  const { t } = useI18n();
  const [muted, setMuted] = useVideoMuted();
  const held = usePlaybackHeld();
  const [failed, setFailed] = useState(false);
  const player = useVideoPlayer(src, (p) => { p.loop = loop; p.muted = feed ? muted : false; });
  useEffect(() => registerPlayer(player), [player]);
  useEffect(() => {
    const sub = player.addListener("statusChange", ({ status }) => setFailed(status === "error"));
    return () => sub.remove();
  }, [player]);
  useEffect(() => { if (feed) player.muted = muted; }, [feed, muted, player]);
  useEffect(() => { if (play && !held && !failed) player.play(); else player.pause(); }, [play, held, failed, player]);
  // إيقاف كامل للصوت عند إزالة المشغّل (مغادرة الشاشة أو تمرير المقطع خارجها)
  useEffect(() => () => { try { player.pause(); } catch { /* محرَّر */ } }, [player]);
  const retry = () => { setFailed(false); try { player.replace(src); if (play) player.play(); } catch { setFailed(true); } };
  return (
    <View style={{ width: "100%", height, backgroundColor: "#000" }}>
      <VideoView player={player} style={StyleSheet.absoluteFill} contentFit={contentFit} nativeControls={controls && !failed} />
      {feed && !failed && (
        <Pressable onPress={() => setMuted(!muted)} accessibilityRole="button" accessibilityLabel={muted ? t("reels.unmute") : t("reels.mute")} hitSlop={8} testID="video-mute"
          style={{ position: "absolute", bottom: 10, end: 10, width: 34, height: 34, borderRadius: 17, backgroundColor: "rgba(0,0,0,.55)", alignItems: "center", justifyContent: "center" }}>
          <Icon name={muted ? "volume-off" : "volume"} size={17} color="#fff" />
        </Pressable>
      )}
      {failed && (
        <View style={[StyleSheet.absoluteFill, { alignItems: "center", justifyContent: "center", gap: S(1), backgroundColor: "rgba(0,0,0,.7)" }]} testID="video-error">
          <Icon name="alert" size={26} color="#fff" />
          <Txt style={{ color: "#fff" }}>{t("video.failed")}</Txt>
          <Button small kind="secondary" title={t("common.retry")} onPress={retry} testID="video-retry" />
        </View>
      )}
    </View>
  );
}

/**
 * مقطع فيديو. داخل الخلاصة: مشغّل واحد فقط للمقطع النشط (يحدده التمرير)، والبقية صورة غلاف
 * بزر تشغيل — فلا تتراكم مشغّلات في الذاكرة. خارجها (صفحة المنشور، المحادثة): مشغّل بعناصر تحكم.
 */
export function VideoBlock({ m, height, autoPlay = false, loop = false, contentFit = "contain" }: { m: MediaItem; height: number; autoPlay?: boolean; loop?: boolean; contentFit?: "contain" | "cover" }) {
  const { t } = useI18n();
  const feed = useFeedPlay(), slot = usePostSlot();
  const src = abs(m.urls.mp4 ?? m.urls.video) ?? null;
  if (!feed || !slot) return <PlayerVideo src={src} height={height} play={autoPlay} loop={loop} contentFit={contentFit} controls={!autoPlay} feed={false} />;
  const key = `${slot}:${m.id}`;
  if (feed.active === key) return <PlayerVideo src={src} height={height} play loop contentFit={contentFit} controls={false} feed />;
  const poster = abs(m.urls.poster);
  return (
    <Pressable onPress={() => feed.setActive(key)} accessibilityRole="button" accessibilityLabel={t("video.play")} style={{ width: "100%", height, backgroundColor: "#000", alignItems: "center", justifyContent: "center" }} testID="video-poster">
      {!!poster && <Image source={{ uri: poster }} style={StyleSheet.absoluteFill} contentFit={contentFit} />}
      <View style={{ width: 54, height: 54, borderRadius: 27, backgroundColor: "rgba(0,0,0,.55)", alignItems: "center", justifyContent: "center" }}><Icon name="play" size={24} color="#fff" fill /></View>
    </Pressable>
  );
}

/** وسيط واحد بأبعاد محددة: صورة (مع إعجاب بالنقرتين) أو مقطع بعناصر تحكم */
function MediaTile({ m, w, h, onDoubleTap }: { m: MediaItem; w: number; h: number; onDoubleTap?: () => void }) {
  const styles = useStyles();
  const { t } = useI18n();
  if (m.status !== "ready") return <View style={[styles.mediaBox, { width: w, height: Math.min(h, 160) }]}><Txt variant="muted">{t("feed.processing")}</Txt></View>;
  if (m.kind === "video") return <View style={[styles.mediaBox, { width: w }]}><VideoBlock m={m} height={h} /></View>;
  const img = <Image source={{ uri: abs(m.urls.md ?? m.urls.lg ?? Object.values(m.urls)[0]) }} style={[styles.mediaBox, { width: w, height: h }]} contentFit="cover" accessibilityLabel={m.alt ?? ""} transition={150} />;
  // النقر المزدوج على الصورة يُعجب بالمنشور (ولا يلغي إعجاباً موجوداً)
  return onDoubleTap ? <DoubleTapLike onDoubleTap={onDoubleTap}>{img}</DoubleTapLike> : img;
}

const ratioOf = (m?: MediaItem) => (m?.width && m?.height ? Math.min(Math.max(m.height / m.width, 0.5), 1.25) : 1);

/** وسائط المنشور: عنصر واحد بحجمه، أو معرض يُسحب أفقياً مع عدّاد ونقاط للصور المتعددة */
function Media({ media, onDoubleTap }: { media: MediaItem[]; onDoubleTap?: () => void }) {
  const { width } = useWindowDimensions();
  const [idx, setIdx] = useState(0);
  // العرض الفعلي لمساحة البطاقة (يختلف بين الخلاصة وصفحة المنشور)؛ تقدير أولي حتى يُقاس
  const [cw, setCw] = useState(0);
  const onLayout = (e: LayoutChangeEvent) => { const v = Math.round(e.nativeEvent.layout.width); if (v > 0 && v !== cw) setCw(v); };
  const w = cw || Math.min(width, 640) - S(8);
  if (!media?.length) return null;
  const items = media.slice(0, 10);
  if (items.length === 1) return <View onLayout={onLayout}><MediaTile m={items[0]} w={w} h={w * ratioOf(items[0])} onDoubleTap={onDoubleTap} /></View>;
  const h = w * ratioOf(items[0]);
  return (
    <View onLayout={onLayout}>
      {/* المعرض بترتيب الصور الطبيعي في كل اللغات حتى يطابق موضع السحب رقم الصورة */}
      <ScrollView horizontal pagingEnabled showsHorizontalScrollIndicator={false} scrollEventThrottle={32} style={{ direction: "ltr", width: w, height: h, borderRadius: R.md }}
        onScroll={(e) => { const i = Math.round(e.nativeEvent.contentOffset.x / w); if (i !== idx) setIdx(Math.max(0, Math.min(items.length - 1, i))); }}
        accessibilityLabel={`${idx + 1}/${items.length}`}>
        {items.map((m) => <MediaTile key={m.id} m={m} w={w} h={h} onDoubleTap={onDoubleTap} />)}
      </ScrollView>
      <View pointerEvents="none" style={{ position: "absolute", top: S(1), end: S(1), backgroundColor: "rgba(0,0,0,0.55)", borderRadius: R.pill, paddingHorizontal: 10, paddingVertical: 3 }}>
        <Text style={{ color: "#fff", fontFamily: FONT.semibold, fontSize: 12 }}>{`${idx + 1}/${items.length}`}</Text>
      </View>
      {/* النقاط بترتيب السحب نفسه (من اليسار) حتى تتحرك مع الصور */}
      <View pointerEvents="none" style={{ flexDirection: "row", justifyContent: "center", gap: 5, marginTop: S(1), direction: "ltr" }}>
        {items.map((m, i) => <View key={m.id} style={{ width: i === idx ? 16 : 6, height: 6, borderRadius: 3, backgroundColor: i === idx ? C.violet : C.surface3 }} />)}
      </View>
    </View>
  );
}

/** نص طويل يُختصر مع «المزيد» (القص عند حدود كلمة؛ يعمل بالطريقة نفسها في التطبيق ونسخة الويب) */
function BodyText({ text }: { text: string }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const lines = text.split("\n");
  const long = text.length > 280 || lines.length > 6;
  if (!long) return <RichText text={text} />;
  let short = lines.slice(0, 6).join("\n");
  if (short.length > 240) { short = short.slice(0, 240); const sp = short.lastIndexOf(" "); if (sp > 160) short = short.slice(0, sp); }
  return (
    <View style={{ gap: 4 }}>
      <RichText text={open ? text : `${short.trimEnd()}…`} />
      <Pressable onPress={() => setOpen((o) => !o)} accessibilityRole="button" hitSlop={8} style={{ alignSelf: "flex-start" }}>
        <Txt style={{ color: C.violet, fontFamily: FONT.semibold }}>{open ? t("postMenu.less") : t("common.more")}</Txt>
      </Pressable>
    </View>
  );
}

/** منشور مقتبس داخل منشور: معاينة مختصرة تفتح الأصل */
function Quoted({ q }: { q: Post }) {
  const { t } = useI18n();
  if (q.unavailable) return <View style={{ borderWidth: 1, borderColor: C.border, borderRadius: R.md, padding: S(1.5) }}><Txt variant="muted">{t("postMenu.origUnavailable")}</Txt></View>;
  const qa = q.author ?? {};
  const m: MediaItem | undefined = q.media?.find((x: MediaItem) => x.status === "ready");
  const thumb = m ? m.urls.poster ?? m.urls.sm ?? m.urls.md : undefined;
  return (
    <Pressy onPress={() => router.push(`/post/${q.id}`)} accessibilityRole="link" scaleTo={0.98} style={{ borderWidth: 1, borderColor: C.border, borderRadius: R.md, padding: S(1.5), gap: S(1), flexDirection: "row" }}>
      <View style={{ flex: 1, gap: 4 }}>
        <Row gap={0.75}><Avatar uri={qa.avatarUrl} name={qa.displayName} size={24} userId={qa.id} open={false} /><Txt variant="bold" numberOfLines={1} style={{ flexShrink: 1 }}>{qa.displayName}</Txt><Verified type={qa.verifiedType} size={14} /></Row>
        {!!q.body && <Txt numberOfLines={3}>{q.body}</Txt>}
      </View>
      {thumb && <Image source={{ uri: abs(thumb) }} style={{ width: 64, height: 64, borderRadius: R.sm }} contentFit="cover" />}
    </Pressy>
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

/** عدّاد قصير لصف الأزرار (124K) حتى لا يُقص رقم ولا يخرج زر من الشاشة */
const shortCount = (n: number, locale: Parameters<typeof fmtNum>[1]) => (n < 1000 ? fmtNum(n, locale) : n < 1e6 ? `${Math.floor(n / 1000)}K` : `${Math.floor(n / 1e6)}M`);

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
      {count !== undefined && <Text numberOfLines={1} style={{ color: on ? C.violet : C.muted, fontSize: 12, fontFamily: FONT.medium }}>{shortCount(count, locale)}</Text>}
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
export function EditPost({ post, onClose, onSaved }: { post: Post; onClose: () => void; onSaved: (p: Post) => void }) {
  const { t, rtl } = useI18n();
  const [body, setBody] = useState<string>(post.body ?? "");
  const [visibility, setVisibility] = useState<string>(post.visibility ?? "public");
  const [allowComments, setAllowComments] = useState(post.allowComments !== false);
  const [allowDownload, setAllowDownload] = useState(post.allowDownload !== false);
  // مفتاح التنزيل يظهر فقط حين يوجد ما يُنزَّل (صورة أو مقطع جاهز)
  const savable = hasSavableMedia(post);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const save = async () => {
    setBusy(true); setErr(null);
    try { const r = await api<{ post: Post }>(`/posts/${post.postId ?? post.id}`, { method: "PATCH", body: { body, visibility, allowComments, ...(savable ? { allowDownload } : {}) } }); onSaved(r.post); }
    catch (e) { setErr(errorText(e, t)); } finally { setBusy(false); }
  };
  return (
    <Sheet onClose={onClose} title={t("postMenu.edit")}>
      <TextInput value={body} onChangeText={setBody} multiline maxLength={5000} autoFocus accessibilityLabel={t("postMenu.edit")}
        style={{ minHeight: 120, maxHeight: 260, borderRadius: R.md, borderWidth: 1, borderColor: C.border, backgroundColor: C.surface2, color: C.text, padding: S(1.5), fontFamily: FONT.regular, fontSize: 16, textAlign: rtl ? "right" : "left", textAlignVertical: "top" }} />
      <Txt variant="label">{t("postMenu.audience")}</Txt>
      <Row gap={1} style={{ flexWrap: "wrap" }}>
        {(["public", "followers", "friends", "private"] as const).map((v) => <Chip key={v} label={t(`feed.${v}`)} active={visibility === v} onPress={() => setVisibility(v)} />)}
      </Row>
      <Txt variant="label">{t("postMenu.postSettings")}</Txt>
      <SwitchRow label={t("postMenu.allowComments")} value={allowComments} onChange={setAllowComments} />
      {savable && <SwitchRow label={t("postMenu.allowDownload")} hint={t("postMenu.allowDownloadHint")} value={allowDownload} onChange={setAllowDownload} />}
      {err && <Txt style={{ color: C.danger }}>{err}</Txt>}
      <Row gap={1}>
        <Button kind="ghost" title={t("common.cancel")} onPress={onClose} style={{ flex: 1 }} />
        <Button title={t("common.save")} loading={busy} disabled={busy} onPress={save} style={{ flex: 1 }} />
      </Row>
    </Sheet>
  );
}

type CardProps = {
  post: Post;
  onRemoved?: (id: string) => void;
  /** حظر أو كتم المؤلف: تُزال كل منشوراته من القائمة الحالية */
  onAuthorHidden?: (authorId: string) => void;
  /** تُعرض شارة «مثبّت» (الملف الشخصي وصفحة المنشور، لا الخلاصة) */
  showPinned?: boolean;
  /** تُستدعى حين يتغير إعادة نشر المشاهد لهذا المنشور */
  onRepostChange?: (on: boolean) => void;
  /** بعد حفظ «تعديل المنشور» (مثلاً لتحديث خانة التعليق في صفحة المنشور) */
  onEdited?: (p: Post) => void;
};

/** إعادة نشر خالصة: ترويسة واضحة باسم من أعاد النشر، ثم المنشور الأصلي بمؤلفه وإحصاءاته وأزراره الحقيقية */
function RepostCard({ post, onRemoved, onAuthorHidden, showPinned, onEdited }: CardProps) {
  const styles = useStyles();
  const { t } = useI18n();
  const { user } = useAuth();
  const toast = useToast();
  const a = post.author ?? {};
  const mine = !!user && user.id === a.id;
  const orig = post.repostOf as Post;
  const removeRepost = async () => {
    try { await api(`/posts/${post.id}`, { method: "DELETE" }); onRemoved?.(post.id); } catch (e) { toast(errorText(e, t)); }
  };
  const header = (
    <Pressable onPress={() => a.username && router.push(`/u/${a.username}`)} accessibilityRole="link" hitSlop={6}
      style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: S(1), marginBottom: S(0.75) }}>
      <Icon name="repost" size={14} color={C.muted} />
      <Txt variant="faint" numberOfLines={1} style={{ flexShrink: 1 }}>{mine ? t("feed.reposted") : t("postMenu.repostedBy", { name: a.displayName ?? a.username ?? "" })} · {timeAgo(post.createdAt, t)}</Txt>
    </Pressable>
  );
  if (orig.unavailable) {
    return (
      <View style={[styles.post, { gap: S(1) }]}>
        {header}
        <Txt variant="muted">{t("postMenu.origUnavailable")}</Txt>
        {mine && <Button small kind="ghost" icon="trash" title={t("postMenu.removeRepost")} onPress={removeRepost} style={{ alignSelf: "flex-start" }} />}
      </View>
    );
  }
  return (
    <View>
      {header}
      {/* إلغاء إعادة النشر من البطاقة يحذف هذا الصف من القائمة أيضاً (الخادم يحذف صف إعادة النشر نفسه) */}
      <PostBody post={orig} showPinned={showPinned} onAuthorHidden={onAuthorHidden} onEdited={onEdited} onRemoved={() => onRemoved?.(post.id)}
        onRepostChange={(on) => { if (!on && mine) onRemoved?.(post.id); }} />
    </View>
  );
}

function PostBody({ post: initial, onRemoved, onAuthorHidden, showPinned, onRepostChange, onEdited }: CardProps) {
  const styles = useStyles();
  const { t, locale } = useI18n();
  const { user } = useAuth();
  const toast = useToast();
  const [post, setPost] = useState<Post>(initial);
  const [giftOpen, setGiftOpen] = useState(false);
  const [prevInitial, setPrevInitial] = useState(initial);
  if (prevInitial !== initial) { setPrevInitial(initial); setPost(initial); }
  const realId: string = post.postId ?? post.id;
  const optimistic = async (patch: Post, call: () => Promise<unknown>) => {
    if (!user) { router.push("/login"); return false; }
    const prev = post; setPost({ ...post, ...patch });
    try { await call(); return true; } catch (e) { setPost(prev); toast(errorText(e, t)); return false; }
  };
  const [picker, setPicker] = useState(false);
  const [editing, setEditing] = useState(false);
  const menu = usePostMenu({ post, setPost, onRemoved, onAuthorHidden, onEdit: () => setEditing(true) });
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
  const save = async () => {
    const was = !!post.viewer?.bookmarked;
    if (await optimistic({ viewer: { ...post.viewer, bookmarked: !was }, counts: { ...post.counts, saves: Math.max(0, (post.counts.saves ?? 0) + (was ? -1 : 1)) } }, () => api(`/posts/${realId}/bookmark`, { method: was ? "DELETE" : "POST" }))) {
      toast(t(was ? "saved.removed" : "saved.savedToast"));
    }
  };
  const repost = async () => {
    const was = !!post.viewer?.reposted;
    if (await optimistic({ viewer: { ...post.viewer, reposted: !was }, counts: { ...post.counts, reposts: Math.max(0, post.counts.reposts + (was ? -1 : 1)) } }, () => api(`/posts/${realId}/repost`, { method: was ? "DELETE" : "POST" }))) {
      onRepostChange?.(!was);
    }
  };
  const a = post.author ?? {};
  const sp = post.sponsored as { campaignId: string } | undefined;
  const currentEmoji = REACTIONS.find((r) => r.type === reaction)?.emoji;
  return (
    <View style={styles.post}>
      <Row>
        <Pressable onPress={() => a.username && router.push(`/u/${a.username}`)} accessibilityRole="link" accessibilityLabel={a.displayName}><Avatar uri={a.avatarUrl} name={a.displayName ?? post.advertiser} size={44} userId={a.id} /></Pressable>
        <Pressable style={{ flex: 1 }} onPress={() => router.push(`/post/${realId}`)}>
          <Row gap={0.5}>
            <Txt variant="bold" numberOfLines={1} style={{ flexShrink: 1 }}>{a.displayName ?? post.advertiser}</Txt>
            <Verified type={a.verifiedType} />
            <PlanBadge plan={a.planKey} />
            {post.featured && !sp && (
              <View style={{ flexDirection: "row", alignItems: "center", gap: 3, paddingHorizontal: 6, paddingVertical: 1, borderRadius: R.pill, borderWidth: 1, borderColor: C.gold }}>
                <Icon name="star" size={11} color={C.gold} fill /><Text style={{ color: C.gold, fontSize: 11, fontFamily: FONT.semibold }}>{t("postMenu.featured")}</Text>
              </View>
            )}
          </Row>
          <Txt variant="faint" numberOfLines={1}>{sp ? t("feed.sponsored") : `${a.username ? `⁨@${a.username}⁩ · ` : ""}${timeAgo(post.publishedAt ?? post.createdAt, t)}`}</Txt>
        </Pressable>
        {showPinned && post.pinned && <View accessible accessibilityLabel={t("postMenu.pinned")} style={{ flexDirection: "row", alignItems: "center", gap: 3 }}><Icon name="pin" size={14} color={C.gold} /><Txt variant="faint" style={{ color: C.gold }}>{t("postMenu.pinned")}</Txt></View>}
        {user && <Action icon="more" label={t("postMenu.options")} onPress={menu.openMenu} />}
      </Row>
      {post.headline && <Txt variant="bold">{post.headline}</Txt>}
      {post.body ? <WithProduct text={post.body}>{(text) => <BodyText text={text} />}</WithProduct> : null}
      {post.poll && <Poll post={post} onChange={setPost} />}
      <Media media={post.media} onDoubleTap={post.counts && user ? likeFromMedia : undefined} />
      <PostLinkButton link={post.link} />
      {post.quoteOf && <Quoted q={post.quoteOf} />}
      {post.counts && <View accessible accessibilityLabel={`${t("feed.views")} ${post.counts.views}`} style={{ flexDirection: "row", alignItems: "center", gap: 4 }}><Icon name="eye" size={14} color={C.muted} /><Txt variant="faint">{fmtNum(post.counts.views, locale)}</Txt></View>}
      {post.counts && (
        <Row gap={0.75} style={{ justifyContent: "space-between" }}>
          <Action icon="heart" emoji={reaction && reaction !== "like" ? currentEmoji : undefined} count={post.counts.likes} on={liked} fill={liked} onPress={like} onLongPress={() => { haptic.select(); setPicker(true); }} label={t("feed.like")} burst={burst} />
          <Action icon="comment" count={post.counts.comments} onPress={() => router.push(`/post/${realId}`)} label={t("feed.comment")} />
          <Action icon="repost" count={post.counts.reposts} on={post.viewer?.reposted} onPress={repost} label={t("feed.repost")} />
          <Action icon="bookmark" on={post.viewer?.bookmarked} fill={post.viewer?.bookmarked} onPress={save} label={t("feed.save")} />
          {user && a.id && user.id !== a.id && !sp && post.giftable && <Action icon="gift" onPress={() => setGiftOpen(true)} label={t("gifts.send")} />}
          <Action icon="share" count={post.counts.shares || undefined} onPress={menu.openShare} label={t("common.share")} />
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
      {menu.node}
      {giftOpen && a.id && <GiftPicker receiverId={a.id} receiverName={a.displayName} postId={realId} onClose={() => setGiftOpen(false)} />}
      {editing && <EditPost post={post} onClose={() => setEditing(false)} onSaved={(p) => { setEditing(false); setPost({ ...post, body: p.body, visibility: p.visibility, allowComments: p.allowComments, allowDownload: p.allowDownload }); onEdited?.(p); toast(t("postMenu.updated")); }} />}
    </View>
  );
}

function PostCardInner(props: CardProps) {
  return isPureRepost(props.post) ? <RepostCard {...props} /> : <PostBody {...props} />;
}
export const PostCard = memo(PostCardInner);

const makeStyles = () => StyleSheet.create({
  post: { backgroundColor: C.surface, borderRadius: R.lg, padding: S(2), gap: S(1.5), borderWidth: 1, borderColor: C.border, ...glow(C.purple, 14, 0.12) },
  mediaBox: { width: "100%", borderRadius: R.md, overflow: "hidden", backgroundColor: C.surface2, alignItems: "center", justifyContent: "center" },
  pollOpt: { minHeight: 44, borderRadius: R.sm, borderWidth: 1, borderColor: C.border, paddingHorizontal: S(1.5), flexDirection: "row", alignItems: "center", overflow: "hidden" },
  act: { flexDirection: "row", alignItems: "center", gap: 4, minHeight: 44, flexShrink: 1, justifyContent: "center" },
});
/** الأنماط تُبنى من لوحة الألوان الحالية وتُعاد عند تبديل الوضع الفاتح/الداكن */
let styles = makeStyles();
let stylesFor = C.bg;
function useStyles() { if (stylesFor !== C.bg) { styles = makeStyles(); stylesFor = C.bg; } return styles; }

export const REACTIONS: { type: string; emoji: string }[] = [
  { type: "like", emoji: "👍" }, { type: "love", emoji: "❤️" }, { type: "haha", emoji: "😂" }, { type: "wow", emoji: "😮" },
  { type: "sad", emoji: "😢" }, { type: "angry", emoji: "😡" }, { type: "fire", emoji: "🔥" }, { type: "clap", emoji: "👏" },
];
