import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { FeedVideo } from "./FeedVideo";
import { PostLinkButton } from "./PostLink";
import { WithProduct } from "./Shop";
import { Link, useNavigate } from "react-router-dom";
import { useI18n } from "../lib/i18n";
import { useAuth } from "../lib/auth";
import { api } from "../lib/api";
import { errorText } from "../lib/errors";
import { fmtNum, timeAgo } from "../lib/format";
import { Icon } from "./Icon";
import { Avatar, Verified, useToast } from "./ui";
import { Burst, stagger, useAppearOnce, useDoubleTap } from "./motion";
import { isReduced } from "../lib/motion";
import { isPureRepost, usePostMenu } from "./PostMenu";
import GiftPicker from "./Gifts";
import { PlanBadge } from "./PlanBadge";

export type Post = Record<string, any>;
type MediaItem = { id: string; kind: string; status: string; urls: Record<string, string>; width?: number | null; height?: number | null; alt?: string | null };

/** يحول الوسوم والإشارات والروابط إلى روابط قابلة للنقر بأمان (بدون HTML خام) */
/** إشارة مخزنة في الخادم: النص المكتوب ← الحساب الحالي (يبقى صحيحاً بعد تغيير اسم المستخدم) */
export type Mention = { handle: string; id: string; username: string };
export function RichText({ text, mentions }: { text: string; mentions?: Mention[] }) {
  const map = new Map((mentions ?? []).map((m) => [m.handle.toLowerCase(), m]));
  const parts = text.split(/((?:^|\s)[#@][\p{L}\p{N}_.]+|https?:\/\/\S+)/gu);
  return <>{parts.map((p, i) => {
    const m = p.match(/^(\s?)([#@])([\p{L}\p{N}_.]+)$/u);
    const stored = m && m[2] === "@" ? map.get(m[3].toLowerCase()) : undefined;
    if (stored) return <span key={i}>{m![1]}<Link className="mention" to={`/u/${stored.username}`}><bdi dir="ltr">@{stored.username}</bdi></Link></span>;
    if (m) return <span key={i}>{m[1]}<Link to={m[2] === "#" ? `/tag/${encodeURIComponent(m[3].toLowerCase())}` : `/u/${m[3]}`}>{m[2]}{m[3]}</Link></span>;
    if (/^https?:\/\//.test(p)) return <a key={i} href={p} target="_blank" rel="noopener noreferrer nofollow ugc">{p.replace(/^https?:\/\//, "").slice(0, 40)}</a>;
    return <span key={i}>{p}</span>;
  })}</>;
}

/** نص المنشور: الطويل يُختصر في الخلاصة مع «المزيد» لعرضه كاملاً (وفي صفحة المنشور يظهر كاملاً) */
function BodyText({ text, full }: { text: string; full?: boolean }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const lines = text.split("\n");
  const long = !full && (text.length > 280 || lines.length > 6);
  if (!long) return <div className="post-body" dir="auto"><RichText text={text} /></div>;
  let short = lines.slice(0, 6).join("\n");
  if (short.length > 240) { short = short.slice(0, 240); const sp = short.lastIndexOf(" "); if (sp > 160) short = short.slice(0, sp); }
  return (
    <div className="post-body" dir="auto">
      <RichText text={open ? text : `${short.trimEnd()}…`} />{" "}
      <button type="button" className="text-more" aria-expanded={open} onClick={() => setOpen((o) => !o)}>{open ? t("postMenu.less") : t("common.more")}</button>
    </div>
  );
}

function MediaTile({ m, gallery }: { m: MediaItem; gallery?: boolean }) {
  const { t } = useI18n();
  const autoPlay = useContext(FeedAutoplayCtx);
  if (m.status !== "ready") return <div className="state small">{t("feed.processing")}</div>;
  if (m.kind === "video") return <FeedVideo src={m.urls.mp4 ?? m.urls.video} poster={m.urls.poster} autoPlay={autoPlay} />;
  const src = m.urls.md ?? m.urls.lg ?? (Object.values(m.urls)[0] as string);
  return <img src={src} srcSet={m.urls.lg ? `${m.urls.md} 720w, ${m.urls.lg} 1440w` : undefined} sizes="(max-width: 640px) 100vw, 640px" alt={m.alt ?? ""} loading="lazy" width={m.width ?? undefined} height={m.height ?? undefined} draggable={false} style={gallery ? { height: "100%" } : undefined} />;
}
/** نسبة الارتفاع إلى العرض محصورة كي لا تطغى صورة طويلة جداً على الخلاصة (مثل التطبيق) */
const ratioOf = (m?: MediaItem) => (m?.width && m?.height ? Math.min(Math.max(m.height / m.width, 0.5), 1.25) : 1);

/** الوسائط: عنصر واحد بحجمه، وأكثر من عنصر معرض يُسحب أفقياً مع عدّاد ونقاط وأزرار تنقل */
function Media({ media, onDoubleTap }: { media: MediaItem[]; onDoubleTap?: () => void }) {
  const { t } = useI18n();
  const [hearts, setHearts] = useState<number[]>([]);
  const [idx, setIdx] = useState(0);
  const timers = useRef<number[]>([]);
  const track = useRef<HTMLDivElement>(null);
  useEffect(() => () => timers.current.forEach(clearTimeout), []);
  // نقرتان على صورة (لا الفيديو: نقرتاه للتحكم بالتشغيل) = إعجاب؛ القلب يظهر في كل مرة لكن النقرة الثانية لا تلغي الإعجاب
  const tap = useDoubleTap((e) => {
    if (!(e.target as HTMLElement).closest("img")) return;
    const k = performance.now();
    setHearts((h) => [...h.slice(-2), k]);
    timers.current.push(window.setTimeout(() => setHearts((h) => h.filter((x) => x !== k)), 950));
    onDoubleTap?.();
  }, !!onDoubleTap);
  if (!media?.length) return null;
  const heartEls = hearts.map((k) => <span key={k} className="dt-heart" data-testid="dt-heart" aria-hidden="true"><Icon name="heart" fill size={96} /></span>);
  if (media.length === 1) {
    return <div className="post-media n1" onPointerUp={onDoubleTap ? tap : undefined}><MediaTile m={media[0]} />{heartEls}</div>;
  }
  const n = media.length;
  const go = (i: number) => { const el = track.current; if (el) el.scrollTo({ left: Math.max(0, Math.min(n - 1, i)) * el.clientWidth, behavior: isReduced() ? "auto" : "smooth" }); };
  return (
    <div className="post-media gallery" onPointerUp={onDoubleTap ? tap : undefined} style={{ aspectRatio: `1 / ${ratioOf(media[0])}` }}>
      {/* المعرض يتحرك من اليسار إلى اليمين في كل اللغات (مثل التطبيق)، فتتطابق النقاط مع اتجاه السحب */}
      <div className="gallery-track" dir="ltr" ref={track} tabIndex={0} aria-roledescription="carousel" aria-label={`${idx + 1}/${n}`}
        onScroll={(e) => { const el = e.currentTarget; const i = Math.round(el.scrollLeft / Math.max(1, el.clientWidth)); if (i !== idx) setIdx(i); }}>
        {media.map((m, i) => <div key={m.id} className="gallery-slide" role="group" aria-roledescription="slide" aria-label={`${i + 1}/${n}`}><MediaTile m={m} gallery /></div>)}
      </div>
      <span className="gallery-count" aria-hidden="true">{idx + 1}/{n}</span>
      {idx > 0 && <button type="button" className="gallery-nav prev" onClick={() => go(idx - 1)} aria-label={t("common.back")}><Icon name="arrow" size={18} /></button>}
      {idx < n - 1 && <button type="button" className="gallery-nav next" onClick={() => go(idx + 1)} aria-label={t("common.next")}><Icon name="chevron" size={18} /></button>}
      <div className="gallery-dots" dir="ltr" aria-hidden="true">{media.map((m, i) => <i key={m.id} className={i === idx ? "on" : undefined} />)}</div>
      {heartEls}
    </div>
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
    <div className="stack-1" style={{ margin: "12px 0" }}>
      <div className="bold">{poll.question}</div>
      {poll.options.map((o: any) => {
        const pct = total ? Math.round((o.votes / total) * 100) : 0;
        return <button key={o.id} className="poll-opt" disabled={voted || closed} onClick={() => vote(o.id)} aria-pressed={poll.myVotes.includes(o.id)}>
          {(voted || closed) && <i className="fill" style={{ width: `${pct}%` }} />}<span className="grow">{o.text}{poll.myVotes.includes(o.id) && " ✓"}</span>{(voted || closed) && <span>{pct}%</span>}
        </button>;
      })}
      <div className="faint xs">{fmtNum(total, locale)} {t("feed.votes")}</div>
    </div>
  );
}

/** منشور مقتبس داخل منشور: معاينة مختصرة تفتح الأصل */
function Quoted({ q }: { q: Post }) {
  const { t } = useI18n();
  if (q.unavailable) return <div className="quoted muted small">{t("postMenu.origUnavailable")}</div>;
  const qa = q.author ?? {};
  const m: MediaItem | undefined = q.media?.find((x: MediaItem) => x.status === "ready");
  const thumb = m ? m.urls.poster ?? m.urls.sm ?? m.urls.md : undefined;
  return (
    <Link to={`/post/${q.id}`} className="quoted">
      <span className="grow stack-1" style={{ minWidth: 0 }}>
        <span className="row" style={{ gap: 6 }}><Avatar src={qa.avatarUrl} name={qa.displayName} size={24} userId={qa.id} open={false} /><b className="ellipsis">{qa.displayName}</b><Verified type={qa.verifiedType} /></span>
        {q.body && <span className="clamp-3 small" dir="auto">{q.body}</span>}
      </span>
      {thumb && <img src={thumb} alt="" className="quoted-thumb" loading="lazy" />}
    </Link>
  );
}

export type CardProps = {
  post: Post;
  onRemoved?: (id: string) => void;
  /** حظر أو كتم المؤلف: تُزال كل منشوراته من القائمة الحالية */
  onAuthorHidden?: (authorId: string) => void;
  /** تُعرض شارة «مثبّت» (الملف الشخصي، لا الخلاصة) */
  showPinned?: boolean;
  /** تُستدعى حين يتغير إعادة نشر المشاهد لهذا المنشور */
  onRepostChange?: (on: boolean) => void;
  /** في الخلاصة يُختصر النص الطويل؛ في صفحة المنشور يظهر كاملاً */
  compact?: boolean;
  /** ترتيب البطاقة في دفعة التحميل لظهور متتابع (اختياري) */
  appear?: number;
  /** بعد حفظ تعديل المنشور من قائمته */
  onEdited?: (p: Post) => void;
};

/** إعادة نشر خالصة: ترويسة واضحة باسم من أعاد النشر، ثم المنشور الأصلي بمؤلفه وإحصاءاته وأزراره الحقيقية */
function RepostCard({ post, onRemoved, onAuthorHidden, showPinned, compact, appear, onEdited }: CardProps) {
  const { t } = useI18n();
  const { user } = useAuth();
  const toast = useToast();
  const animate = useAppearOnce(post.id, appear);
  const a = post.author ?? {};
  const mine = !!user && user.id === a.id;
  const orig = post.repostOf as Post;
  const removeRepost = async () => {
    try { await api(`/posts/${post.id}`, { method: "DELETE" }); onRemoved?.(post.id); } catch (e) { toast(errorText(e, t)); }
  };
  const header = (
    <Link to={`/u/${a.username}`} className="repost-head">
      <Icon name="repost" size={14} />
      <span className="ellipsis">{mine ? t("feed.reposted") : t("postMenu.repostedBy", { name: a.displayName ?? a.username ?? "" })} · {timeAgo(post.createdAt, t)}</span>
    </Link>
  );
  const wrap = (c: ReactNode) => <div className={`repost-wrap${animate ? " appear" : ""}`} style={animate ? stagger(appear ?? 0) : undefined} data-repost-id={post.id}>{c}</div>;
  if (orig.unavailable) {
    return wrap(
      <article className="post">
        {header}
        <div className="muted small" style={{ marginTop: 8 }}>{t("postMenu.origUnavailable")}</div>
        {mine && <button className="btn btn-ghost btn-sm" style={{ marginTop: 12 }} onClick={removeRepost}><Icon name="trash" size={16} />{t("postMenu.removeRepost")}</button>}
      </article>,
    );
  }
  // إلغاء إعادة النشر من البطاقة يحذف هذا الصف من القائمة أيضاً (الخادم يحذف صف إعادة النشر نفسه)
  return wrap(<>{header}<PostBody post={orig} compact={compact} showPinned={showPinned} onAuthorHidden={onAuthorHidden} onEdited={onEdited} onRemoved={() => onRemoved?.(post.id)} onRepostChange={(on) => { if (!on && mine) onRemoved?.(post.id); }} /></>);
}

function PostBody({ post: initial, onRemoved, onAuthorHidden, showPinned, onRepostChange, compact, appear, onEdited }: CardProps) {
  const { t, locale } = useI18n();
  const { user } = useAuth();
  const toast = useToast();
  const nav = useNavigate();
  const [post, setPost] = useState<Post>(initial);
  const [prevInitial, setPrevInitial] = useState(initial);
  if (prevInitial !== initial) { setPrevInitial(initial); setPost(initial); }
  const ref = useRef<HTMLElement>(null);
  const viewed = useRef(false);
  const sp = post.sponsored as { campaignId: string; token: string; placement: string; cta?: { url: string; label: string } } | undefined;
  const realId: string = post.postId ?? post.id;
  const animate = useAppearOnce(post.id, appear);
  const menu = usePostMenu({ post, setPost: (fn) => setPost(fn), onRemoved, onAuthorHidden, onEdited });
  // قفزة أيقونة الإجراء عند تبديله، وانفجار جزيئات عند الإعجاب
  const [pops, setPops] = useState<Record<string, { k: number; on: boolean }>>({});
  const [burst, setBurst] = useState(0);
  const [gifting, setGifting] = useState(false);
  const bump = (name: string, on: boolean) => setPops((p) => ({ ...p, [name]: { k: (p[name]?.k ?? 0) + 1, on } }));
  const popIcon = (name: string, icon: ReactNode) => { const p = pops[name]; return <span key={p?.k ?? 0} className={p ? (p.on ? "pop-in" : "pop-out") : undefined} style={{ display: "inline-grid" }}>{icon}</span>; };

  // تسجيل المشاهدة/الظهور فقط عند ظهور 50% من البطاقة فعلياً
  useEffect(() => {
    const el = ref.current;
    if (!el || !user) return;
    const ob = new IntersectionObserver(([e]) => {
      if (!e.isIntersecting || viewed.current) return;
      viewed.current = true;
      if (sp) api("/ads/events", { body: { campaignId: sp.campaignId, token: sp.token, placement: sp.placement, type: "impression" } }).catch(() => {});
      else if (post.type !== "ad") api(`/posts/${realId}/view`, { body: { watchMs: 0 } }).catch(() => {});
    }, { threshold: 0.5 });
    ob.observe(el);
    return () => ob.disconnect();
  }, [user, sp, realId, post.type]);

  const need = () => { if (!user) { nav("/login"); return false; } return true; };
  const optimistic = async (patch: (p: Post) => Post, call: () => Promise<unknown>) => {
    if (!need()) return false;
    const prev = post; setPost(patch);
    try { await call(); return true; } catch (e) { setPost(prev); toast(errorText(e, t)); return false; }
  };
  const liked = !!post.viewer?.reaction;
  const like = () => { if (user) { bump("like", !liked); if (!liked) setBurst((b) => b + 1); } return toggleLike(); };
  // نقرتان على الصورة: إعجاب فقط (لا تلغي إعجاباً موجوداً)، والقلب الكبير يظهر في الحالتين
  const likeOnly = () => { if (!liked) like(); };
  const toggleLike = () => optimistic((p) => ({ ...p, viewer: { ...p.viewer, reaction: liked ? null : "like" }, counts: { ...p.counts, likes: Math.max(0, p.counts.likes + (liked ? -1 : 1)) } }), () => api(`/posts/${realId}/react`, liked ? { method: "DELETE" } : { body: { type: "like" } }));
  const save = async () => {
    const was = !!post.viewer?.bookmarked;
    if (user) bump("save", !was);
    if (await optimistic((p) => ({ ...p, viewer: { ...p.viewer, bookmarked: !was }, counts: { ...p.counts, saves: Math.max(0, (p.counts.saves ?? 0) + (was ? -1 : 1)) } }), () => api(`/posts/${realId}/bookmark`, { method: was ? "DELETE" : "POST" }))) {
      toast(t(was ? "saved.removed" : "saved.savedToast"));
    }
  };
  const repost = async () => {
    const was = !!post.viewer?.reposted;
    if (user) bump("repost", !was);
    if (await optimistic((p) => ({ ...p, viewer: { ...p.viewer, reposted: !was }, counts: { ...p.counts, reposts: Math.max(0, p.counts.reposts + (was ? -1 : 1)) } }), () => api(`/posts/${realId}/repost`, { method: was ? "DELETE" : "POST" }))) {
      onRepostChange?.(!was);
    }
  };
  const a = post.author ?? {};
  const shares: number = post.counts?.shares ?? 0;
  return (
    <article className={`post${post.featured && !sp ? " featured" : ""}${animate ? " appear" : ""}`} style={animate ? stagger(appear ?? 0) : undefined} ref={ref} data-post-id={realId}>
      <header className="row-2">
        <Link to={`/u/${a.username}`} aria-label={a.displayName}><Avatar src={a.avatarUrl} name={a.displayName ?? post.advertiser} size={44} userId={a.id} /></Link>
        <div className="grow" style={{ minWidth: 0 }}>
          <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
            <Link to={`/u/${a.username}`} className="bold ellipsis">{a.displayName ?? post.advertiser}</Link>
            <Verified type={a.verifiedType} />
            <PlanBadge plan={a.planKey} />
            {post.featured && !sp && <span className="post-badge gold"><Icon name="star" size={11} fill />{t("postMenu.featured")}</span>}
          </div>
          <div className="faint xs">{sp ? <span className="sponsored">{t("feed.sponsored")}</span> : <Link to={`/post/${realId}`}>{a.username && <><bdi dir="ltr">@{a.username}</bdi> · </>}{timeAgo(post.publishedAt ?? post.createdAt, t)}</Link>}</div>
        </div>
        {showPinned && post.pinned && <span className="post-badge gold" aria-label={t("postMenu.pinned")}><Icon name="pin" size={12} />{t("postMenu.pinned")}</span>}
        {user && <button className="icon-btn" aria-label={t("postMenu.options")} aria-haspopup="menu" onClick={menu.openMenu}><Icon name="more" /></button>}
      </header>
      {post.headline && <div className="bold" style={{ marginTop: 12 }}>{post.headline}</div>}
      {post.body && <WithProduct text={post.body}>{(text) => <BodyText text={text} full={!compact} />}</WithProduct>}
      {post.poll && <Poll post={post} onChange={setPost} />}
      <Media media={post.media} onDoubleTap={post.counts && user ? likeOnly : undefined} />
      <PostLinkButton link={post.link} />
      {post.quoteOf && <Quoted q={post.quoteOf} />}
      {sp?.cta && <a className="btn btn-blue btn-block" href={sp.cta.url} target="_blank" rel="noopener noreferrer sponsored" onClick={() => api("/ads/events", { body: { campaignId: sp.campaignId, token: sp.token, placement: sp.placement, type: "click" } }).catch(() => {})}>{sp.cta.label.replace(/_/g, " ")}</a>}
      {post.counts && <footer className="post-actions">
        <button className={`act ${liked ? "on" : ""}`} onClick={like} aria-pressed={liked} aria-label={t("feed.like")}><span className="like-ic">{popIcon("like", <Icon name="heart" fill={liked} size={20} />)}<Burst trigger={burst} /></span>{fmtNum(post.counts.likes, locale)}</button>
        <Link className="act" to={`/post/${realId}`} aria-label={t("feed.comment")}><Icon name="comment" size={20} />{fmtNum(post.counts.comments, locale)}</Link>
        <button className={`act ${post.viewer?.reposted ? "on" : ""}`} onClick={repost} aria-pressed={!!post.viewer?.reposted} aria-label={t("feed.repost")}>{popIcon("repost", <Icon name="repost" size={20} />)}{fmtNum(post.counts.reposts, locale)}</button>
        <span className="act" aria-label={t("feed.views")}><Icon name="eye" size={20} />{fmtNum(post.counts.views, locale)}</span>
        <button className={`act ${post.viewer?.bookmarked ? "on" : ""}`} onClick={save} aria-pressed={!!post.viewer?.bookmarked} aria-label={t("feed.save")}>{popIcon("save", <Icon name="bookmark" fill={post.viewer?.bookmarked} size={20} />)}</button>
        <button className="act" onClick={menu.openShare} aria-label={t("common.share")} aria-haspopup="dialog"><Icon name="share" size={20} />{shares > 0 && fmtNum(shares, locale)}</button>
        {user && a.id && user.id !== a.id && !post.advertiser && post.giftable && <button className="act" onClick={() => setGifting(true)} aria-label={t("gifts.send")} title={t("gifts.send")} data-testid="post-gift"><Icon name="gift" size={20} /></button>}
      </footer>}
      {gifting && <GiftPicker receiverId={a.id} receiverName={a.displayName} postId={realId} onClose={() => setGifting(false)} />}
      {menu.node}
    </article>
  );
}

export function PostCard(props: CardProps) {
  if (isPureRepost(props.post)) return <RepostCard {...props} />;
  return <PostBody {...props} />;
}

/** داخل الخلاصة فقط: تشغيل تلقائي بحسب الظهور */
export const FeedAutoplayCtx = createContext(false);
