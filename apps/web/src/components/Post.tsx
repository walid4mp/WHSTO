import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useI18n } from "../lib/i18n";
import { useAuth } from "../lib/auth";
import { api } from "../lib/api";
import { errorText } from "../lib/errors";
import { fmtNum, timeAgo } from "../lib/format";
import { Icon } from "./Icon";
import { Avatar, Verified, useToast, Modal } from "./ui";
import { Burst, stagger, useAppearOnce, useDoubleTap } from "./motion";

export type Post = Record<string, any>;

/** يحول الوسوم والإشارات والروابط إلى روابط قابلة للنقر بأمان (بدون HTML خام) */
export function RichText({ text }: { text: string }) {
  const parts = text.split(/((?:^|\s)[#@][\p{L}\p{N}_.]+|https?:\/\/\S+)/gu);
  return <>{parts.map((p, i) => {
    const m = p.match(/^(\s?)([#@])([\p{L}\p{N}_.]+)$/u);
    if (m) return <span key={i}>{m[1]}<Link to={m[2] === "#" ? `/tag/${encodeURIComponent(m[3].toLowerCase())}` : `/u/${m[3]}`}>{m[2]}{m[3]}</Link></span>;
    if (/^https?:\/\//.test(p)) return <a key={i} href={p} target="_blank" rel="noopener noreferrer nofollow ugc">{p.replace(/^https?:\/\//, "").slice(0, 40)}</a>;
    return <span key={i}>{p}</span>;
  })}</>;
}

function Media({ media, onView, onDoubleTap }: { media: Array<Record<string, any>>; onView?: () => void; onDoubleTap?: () => void }) {
  const { t } = useI18n();
  const [hearts, setHearts] = useState<number[]>([]);
  const timers = useRef<number[]>([]);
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
  return (
    <div className={`post-media n${Math.min(media.length, 4)}`} onPointerUp={onDoubleTap ? tap : undefined}>
      {media.slice(0, 4).map((m) => m.status !== "ready" ? <div key={m.id} className="state small">{t("feed.processing")}</div>
        : m.kind === "video" ? <video key={m.id} src={m.urls.mp4 ?? m.urls.video} poster={m.urls.poster} controls playsInline preload="metadata" onPlay={onView} />
        : <img key={m.id} src={m.urls.md ?? m.urls.lg ?? Object.values(m.urls)[0] as string} srcSet={m.urls.lg ? `${m.urls.md} 720w, ${m.urls.lg} 1440w` : undefined} sizes="(max-width: 640px) 100vw, 640px" alt={m.alt ?? ""} loading="lazy" width={m.width ?? undefined} height={m.height ?? undefined} draggable={false} />)}
      {hearts.map((k) => <span key={k} className="dt-heart" data-testid="dt-heart" aria-hidden="true"><Icon name="heart" fill size={96} /></span>)}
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

/** appear: ترتيب البطاقة في دفعة التحميل لظهور متتابع (اختياري) */
export function PostCard({ post: initial, onRemoved, compact, appear }: { post: Post; onRemoved?: (id: string) => void; compact?: boolean; appear?: number }) {
  const { t, locale } = useI18n();
  const { user } = useAuth();
  const toast = useToast();
  const nav = useNavigate();
  const [post, setPost] = useState<Post>(initial);
  const [menu, setMenu] = useState(false);
  const [why, setWhy] = useState<string[] | null>(null);
  const ref = useRef<HTMLElement>(null);
  const viewed = useRef(false);
  const sp = post.sponsored as { campaignId: string; token: string; placement: string; cta?: { url: string; label: string } } | undefined;
  const realId: string = post.postId ?? post.id;
  const animate = useAppearOnce(post.id, appear);
  // قفزة أيقونة الإجراء عند تبديله، وانفجار جزيئات عند الإعجاب
  const [pops, setPops] = useState<Record<string, { k: number; on: boolean }>>({});
  const [burst, setBurst] = useState(0);
  const bump = (name: string, on: boolean) => setPops((p) => ({ ...p, [name]: { k: (p[name]?.k ?? 0) + 1, on } }));
  const popIcon = (name: string, icon: ReactNode) => { const p = pops[name]; return <span key={p?.k ?? 0} className={p ? (p.on ? "pop-in" : "pop-out") : undefined} style={{ display: "inline-grid" }}>{icon}</span>; };
  useEffect(() => setPost(initial), [initial]);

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

  if (post.repostOf && !post.body) {
    if (post.repostOf.unavailable) return null;
    return <div className={animate ? "appear" : undefined} style={animate ? stagger(appear ?? 0) : undefined}><div className="faint xs row" style={{ marginBottom: 6 }}><Icon name="repost" size={14} /> @{post.author?.username}</div><PostCard post={post.repostOf} compact={compact} /></div>;
  }
  const need = () => { if (!user) { nav("/login"); return false; } return true; };
  const optimistic = async (patch: Post, call: () => Promise<unknown>) => {
    if (!need()) return;
    const prev = post; setPost({ ...post, ...patch });
    try { await call(); } catch (e) { setPost(prev); toast(errorText(e, t)); }
  };
  const liked = !!post.viewer?.reaction;
  const like = () => { if (user) { bump("like", !liked); if (!liked) setBurst((b) => b + 1); } return toggleLike(); };
  // نقرتان على الصورة: إعجاب فقط (لا تلغي إعجاباً موجوداً)، والقلب الكبير يظهر في الحالتين
  const likeOnly = () => { if (!liked) like(); };
  const toggleLike = () => optimistic({ viewer: { ...post.viewer, reaction: liked ? null : "like" }, counts: { ...post.counts, likes: post.counts.likes + (liked ? -1 : 1) } }, () => api(`/posts/${realId}/react`, liked ? { method: "DELETE" } : { body: { type: "like" } }));
  const save = () => { if (user) bump("save", !post.viewer?.bookmarked); return saveRaw(); };
  const saveRaw = () => optimistic({ viewer: { ...post.viewer, bookmarked: !post.viewer.bookmarked } }, () => api(`/posts/${realId}/bookmark`, post.viewer.bookmarked ? { method: "DELETE" } : { method: "POST" }));
  const repost = () => { if (user) bump("repost", !post.viewer?.reposted); return repostRaw(); };
  const repostRaw = () => optimistic({ viewer: { ...post.viewer, reposted: !post.viewer.reposted }, counts: { ...post.counts, reposts: post.counts.reposts + (post.viewer.reposted ? -1 : 1) } }, () => api(`/posts/${realId}/repost`, post.viewer.reposted ? { method: "DELETE" } : { method: "POST" }));
  const share = async () => {
    const url = `${location.origin}/p/post/${realId}`;
    try { if (navigator.share) await navigator.share({ url }); else { await navigator.clipboard.writeText(url); toast(t("common.copied")); } api(`/posts/${realId}/share`, { method: "POST" }).catch(() => {}); } catch { /* أُلغيت المشاركة */ }
  };
  const del = async () => { try { await api(`/posts/${realId}`, { method: "DELETE" }); toast(t("feed.deleted")); onRemoved?.(post.id); } catch (e) { toast(errorText(e, t)); } };
  const report = async () => { if (!need()) return; try { await api("/reports", { body: { targetType: "post", targetId: realId, reason: "other" } }); toast(t("common.done")); } catch (e) { toast(errorText(e, t)); } setMenu(false); };
  const notInterested = async () => { if (sp) await api(`/ads/${sp.campaignId}/feedback`, { body: { reason: "irrelevant" } }).catch(() => {}); else await api(`/posts/${realId}/not-interested`, { method: "POST" }).catch(() => {}); onRemoved?.(post.id); };
  const showWhy = async () => {
    setMenu(false);
    if (sp) { try { const r = await api<{ reasons: string[]; sponsor: string }>(`/ads/${sp.campaignId}/why`); setWhy([r.sponsor, ...r.reasons]); } catch (e) { toast(errorText(e, t)); } }
    else setWhy([t(`feed.reasons.${post.reason ?? "popular"}`)]);
  };
  const a = post.author ?? {};
  return (
    <article className={animate ? "post appear" : "post"} style={animate ? stagger(appear ?? 0) : undefined} ref={ref}>
      <header className="row-2">
        <Link to={`/u/${a.username}`}><Avatar src={a.avatarUrl} name={a.displayName ?? post.advertiser} size={44} /></Link>
        <div className="grow">
          <div className="row"><Link to={`/u/${a.username}`} className="bold ellipsis">{a.displayName ?? post.advertiser}</Link><Verified type={a.verifiedType} /></div>
          <div className="faint xs">{sp ? <span className="sponsored">{t("feed.sponsored")}</span> : <Link to={`/post/${realId}`}>{a.username && <><bdi dir="ltr">@{a.username}</bdi> · </>}{timeAgo(post.publishedAt ?? post.createdAt, t)}</Link>}</div>
        </div>
        <div style={{ position: "relative" }}>
          <button className="icon-btn" aria-label={t("common.more")} aria-expanded={menu} onClick={() => setMenu(!menu)}><Icon name="more" /></button>
          {menu && <div className="card" style={{ position: "absolute", insetInlineEnd: 0, top: 40, zIndex: 5, minWidth: 200, padding: 8 }} role="menu">
            <button className="btn btn-block" style={{ justifyContent: "flex-start", background: "none" }} onClick={showWhy}>{t("feed.why")}</button>
            {user?.id === a.id ? <button className="btn btn-block" style={{ justifyContent: "flex-start", background: "none", color: "var(--danger)" }} onClick={del}>{t("feed.deletePost")}</button>
              : <><button className="btn btn-block" style={{ justifyContent: "flex-start", background: "none" }} onClick={notInterested}>{t("feed.notInterested")}</button><button className="btn btn-block" style={{ justifyContent: "flex-start", background: "none" }} onClick={report}>{t("common.report")}</button></>}
          </div>}
        </div>
      </header>
      {post.headline && <div className="bold" style={{ marginTop: 12 }}>{post.headline}</div>}
      {post.body && <div className="post-body" dir="auto"><RichText text={compact && post.body.length > 400 ? post.body.slice(0, 400) + "…" : post.body} /></div>}
      {post.poll && <Poll post={post} onChange={setPost} />}
      <Media media={post.media} onDoubleTap={post.counts && user ? likeOnly : undefined} />
      {post.quoteOf && !post.quoteOf.unavailable && <div style={{ border: "1px solid var(--border)", borderRadius: 12, padding: 12 }}><PostCard post={post.quoteOf} compact /></div>}
      {sp?.cta && <a className="btn btn-blue btn-block" href={sp.cta.url} target="_blank" rel="noopener noreferrer sponsored" onClick={() => api("/ads/events", { body: { campaignId: sp.campaignId, token: sp.token, placement: sp.placement, type: "click" } }).catch(() => {})}>{sp.cta.label.replace(/_/g, " ")}</a>}
      {post.counts && <footer className="post-actions">
        <button className={`act ${liked ? "on" : ""}`} onClick={like} aria-pressed={liked} aria-label={t("feed.like")}><span className="like-ic">{popIcon("like", <Icon name="heart" fill={liked} size={20} />)}<Burst trigger={burst} /></span>{fmtNum(post.counts.likes, locale)}</button>
        <Link className="act" to={`/post/${realId}`} aria-label={t("feed.comment")}><Icon name="comment" size={20} />{fmtNum(post.counts.comments, locale)}</Link>
        <button className={`act ${post.viewer?.reposted ? "on" : ""}`} onClick={repost} aria-pressed={!!post.viewer?.reposted} aria-label={t("feed.repost")}>{popIcon("repost", <Icon name="repost" size={20} />)}{fmtNum(post.counts.reposts, locale)}</button>
        <span className="act" aria-label={t("feed.views")}><Icon name="eye" size={20} />{fmtNum(post.counts.views, locale)}</span>
        <button className={`act ${post.viewer?.bookmarked ? "on" : ""}`} onClick={save} aria-pressed={!!post.viewer?.bookmarked} aria-label={t("feed.save")}>{popIcon("save", <Icon name="bookmark" fill={post.viewer?.bookmarked} size={20} />)}</button>
        <button className="act" onClick={share} aria-label={t("common.share")}><Icon name="share" size={20} /></button>
      </footer>}
      {why && <Modal title={t("feed.why")} onClose={() => setWhy(null)}><ul className="stack-1" style={{ margin: 0, paddingInlineStart: 20 }}>{why.map((w, i) => <li key={i}>{w.includes("_") ? w.replace(/_/g, " ") : w}</li>)}</ul><p className="faint small" style={{ marginTop: 16 }}><Link to="/settings">{t("settings.personalization")}</Link></p></Modal>}
    </article>
  );
}
