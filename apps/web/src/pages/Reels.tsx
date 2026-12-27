import { memo, useCallback, useEffect, useRef, useState } from "react";
import { PostLinkButton } from "../components/PostLink";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { api, isTransientError, onReconnected } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useI18n } from "../lib/i18n";
import { errorText } from "../lib/errors";
import { fmtNum } from "../lib/format";
import { isReduced } from "../lib/motion";
import Composer from "../components/Composer";
import GiftPicker from "../components/Gifts";
import { RichText, type Post } from "../components/Post";
import { usePostMenu } from "../components/PostMenu";
import { Avatar, Empty, ErrorState, Modal, Spinner, Verified, useToast } from "../components/ui";
import { useTabRefresh } from "../lib/tabRefresh";
import { pauseAllMedia } from "../lib/playback";
import { Burst } from "../components/motion";
import { Icon } from "../components/Icon";
import { ReelStage } from "../components/reels/ReelStage";
import { ReelEditor } from "../components/reels/ReelEditor";
import { useReelStickers } from "../components/reels/Interactive";
import type { ReelEdit, ReelMusicView } from "../components/reels/model";
import { PlanBadge } from "../components/PlanBadge";

type Media = { id: string; kind: string; status: string; urls: Record<string, string>; durationMs?: number | null; width?: number | null; height?: number | null };
/** المقطع العمودي يملأ الإطار، والأفقي يظهر كاملاً بحواف سوداء بدل قصّ أطرافه */
const videoClass = (m: Media) => (m.width && m.height && m.width / m.height > 0.8 ? "reel-video contain" : "reel-video");

/** المقطع نفسه: يُحمَّل للريل الظاهر والمجاور (تحميل مسبق)، ويعرض الغلاف حتى يجهز، وحالة خطأ مع إعادة المحاولة */
function ReelVideo({ m, playing, muted, active, onSoundBlocked }: { m: Media; playing: boolean; muted: boolean; active: boolean; onSoundBlocked: () => void }) {
  const { t } = useI18n();
  const v = useRef<HTMLVideoElement>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "waiting" | "error">("loading");
  const [progress, setProgress] = useState(0);
  // خاصية الكتم تُضبط مباشرة: React لا يحدّث muted على عنصر الفيديو بعد أول عرض
  useEffect(() => { if (v.current) v.current.muted = muted; }, [muted]);
  useEffect(() => {
    const el = v.current;
    if (!el) return;
    if (!playing) { el.pause(); return; }
    el.play().catch((e: DOMException) => {
      // المتصفح يمنع التشغيل بالصوت قبل أي تفاعل مع الصفحة: نشغّله مكتوماً ونُظهر زر الصوت
      if (e.name === "NotAllowedError" && !el.muted) { el.muted = true; onSoundBlocked(); el.play().catch(() => {}); }
    });
  }, [playing, onSoundBlocked]);
  const retry = () => { const el = v.current; if (!el) return; setStatus("loading"); el.load(); if (playing) el.play().catch(() => {}); };
  return (
    <>
      <video ref={v} data-media="" className={videoClass(m)} src={m.urls.mp4 ?? m.urls.video} poster={m.urls.poster} loop playsInline preload="auto" muted={muted}
        onLoadedData={() => setStatus("ready")} onPlaying={() => setStatus("ready")} onWaiting={() => setStatus("waiting")} onError={() => setStatus("error")}
        onTimeUpdate={(e) => { if (active) { const el = e.currentTarget; setProgress(el.duration ? Math.min(1, el.currentTime / el.duration) : 0); } }} />
      {active && (status === "loading" || status === "waiting") && <div className="reel-center" aria-hidden="true"><Spinner /></div>}
      {status === "error" && (
        <div className="reel-center reel-error" role="alert">
          <span>{t("errors.media_failed")}</span>
          <button className="btn btn-sm" onClick={retry}><Icon name="refresh" size={16} />{t("common.retry")}</button>
        </div>
      )}
      {active && <div className="reel-progress" aria-hidden="true"><i style={{ width: `${progress * 100}%` }} /></div>}
    </>
  );
}

type ReelProps = {
  post: Post; index: number; active: boolean; near: boolean; muted: boolean; visible: boolean;
  onToggleMute: () => void; onSoundBlocked: () => void;
  update: (id: string, fn: (p: Post) => Post) => void;
  remove: (id: string) => void;
  hideAuthor: (authorId: string) => void;
  pauseKey: number;
};

/** ريل واحد: نقرة للإيقاف/التشغيل، نقرتان للإعجاب، وكل الأزرار تتصل بالخادم فعلياً (مثل التطبيق) */
const Reel = memo(function Reel({ post, index, active, near, muted, visible, onToggleMute, onSoundBlocked, update, remove, hideAuthor, pauseKey }: ReelProps) {
  const { t, locale } = useI18n();
  const { user } = useAuth();
  const toast = useToast();
  const nav = useNavigate();
  const realId: string = post.postId ?? post.id;
  const m: Media | undefined = post.media?.find((x: Media) => x.kind === "video") ?? post.media?.[0];
  const a = post.author ?? {};
  const mine = !!user && user.id === a.id;
  const [paused, setPaused] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [gifting, setGifting] = useState(false);
  const [burst, setBurst] = useState(0);
  const [hearts, setHearts] = useState<number[]>([]);
  const [pops, setPops] = useState<Record<string, { k: number; on: boolean }>>({});
  // العودة إلى ريل سبق إيقافه تشغّله من جديد، ومغادرته تطوي الوصف
  const [wasActive, setWasActive] = useState(active);
  if (wasActive !== active) { setWasActive(active); if (active) setPaused(false); else setExpanded(false); }
  // المسافة من لوحة المفاتيح تبدّل الإيقاف للريل الظاهر
  const [lastPauseKey, setLastPauseKey] = useState(pauseKey);
  if (lastPauseKey !== pauseKey) { setLastPauseKey(pauseKey); if (active) setPaused((x) => !x); }
  const playing = active && !paused && visible;
  const setPost = useCallback((fn: (p: Post) => Post) => update(post.id, fn), [update, post.id]);
  const menu = usePostMenu({ post, setPost, onRemoved: remove, onAuthorHidden: hideAuthor });

  // زمن المشاهدة الفعلي (دون فترات الإيقاف) يُرسل عند مغادرة الريل؛ الحفظ والتنزيل لا يُحتسبان مشاهدة
  const watch = useRef({ ms: 0, at: 0 });
  useEffect(() => {
    if (!playing) return;
    watch.current.at = Date.now();
    return () => { if (watch.current.at) { watch.current.ms += Date.now() - watch.current.at; watch.current.at = 0; } };
  }, [playing]);
  useEffect(() => {
    if (!active || !user) return;
    watch.current = { ms: 0, at: watch.current.at };
    return () => {
      const ms = Math.min(watch.current.ms + (watch.current.at ? Date.now() - watch.current.at : 0), 3_600_000);
      const dur = m?.durationMs ?? 0;
      api(`/posts/${realId}/view`, { body: { watchMs: Math.round(ms), completed: dur > 0 && ms >= dur * 0.95 } }).catch(() => {});
    };
  }, [active]); // eslint-disable-line react-hooks/exhaustive-deps

  const need = () => { if (!user) { nav("/login"); return false; } return true; };
  const optimistic = async (patch: (p: Post) => Post, call: () => Promise<unknown>) => {
    if (!need()) return false;
    const prev = post;
    setPost(patch);
    try { await call(); return true; } catch (e) { setPost(() => prev); toast(errorText(e, t)); return false; }
  };
  const bump = (name: string, on: boolean) => setPops((p) => ({ ...p, [name]: { k: (p[name]?.k ?? 0) + 1, on } }));
  const liked = !!post.viewer?.reaction;
  const like = (only = false) => {
    if (only && liked) return;
    if (!liked) setBurst((b) => b + 1);
    bump("like", !liked);
    void optimistic((p) => ({ ...p, viewer: { ...p.viewer, reaction: liked ? null : "like" }, counts: { ...p.counts, likes: Math.max(0, p.counts.likes + (liked ? -1 : 1)) } }),
      () => api(`/posts/${realId}/react`, liked ? { method: "DELETE" } : { body: { type: "like" } }));
  };
  const save = async () => {
    const was = !!post.viewer?.bookmarked;
    bump("save", !was);
    if (await optimistic((p) => ({ ...p, viewer: { ...p.viewer, bookmarked: !was }, counts: { ...p.counts, saves: Math.max(0, (p.counts.saves ?? 0) + (was ? -1 : 1)) } }), () => api(`/posts/${realId}/bookmark`, { method: was ? "DELETE" : "POST" }))) {
      toast(t(was ? "saved.removed" : "saved.savedToast"));
    }
  };
  const repost = async () => {
    const was = !!post.viewer?.reposted;
    bump("repost", !was);
    if (await optimistic((p) => ({ ...p, viewer: { ...p.viewer, reposted: !was }, counts: { ...p.counts, reposts: Math.max(0, p.counts.reposts + (was ? -1 : 1)) } }), () => api(`/posts/${realId}/repost`, { method: was ? "DELETE" : "POST" }))) {
      toast(t(was ? "common.done" : "feed.reposted"));
    }
  };
  const follow = async () => {
    if (!need()) return;
    try { const r = await api<{ status: string }>(`/users/${a.id}/follow`, { method: "POST" }); setPost((p) => ({ ...p, viewer: { ...p.viewer, follow: r.status } })); }
    catch (e) { toast(errorText(e, t)); }
  };

  // نقرة واحدة = إيقاف/تشغيل (بعد مهلة قصيرة للتمييز)، ونقرتان = إعجاب مع قلب كبير
  const tap = useRef<{ t: number; x: number; y: number; timer: number } | null>(null);
  useEffect(() => () => { if (tap.current) clearTimeout(tap.current.timer); }, []);
  const onStage = (e: React.MouseEvent) => {
    if (e.detail === 0) { setPaused((x) => !x); return; } // تفعيل من لوحة المفاتيح
    const l = tap.current;
    if (l && e.timeStamp - l.t < 300 && Math.abs(e.clientX - l.x) < 30 && Math.abs(e.clientY - l.y) < 30) {
      clearTimeout(l.timer); tap.current = null;
      if (!need()) return;
      const k = performance.now();
      setHearts((h) => [...h.slice(-2), k]);
      window.setTimeout(() => setHearts((h) => h.filter((x) => x !== k)), 950);
      like(true);
      return;
    }
    if (l) clearTimeout(l.timer);
    tap.current = { t: e.timeStamp, x: e.clientX, y: e.clientY, timer: window.setTimeout(() => { tap.current = null; if (active) setPaused((x) => !x); }, 260) };
  };

  // الريل المحرَّر (نصوص وملصقات بتوقيت، فلتر، سرعة، قص، موسيقى) يُعرض بنفس مسرح المحرر
  const edit: ReelEdit | null = post.edit ?? null;
  const music: ReelMusicView | null = post.music ?? null;
  const advanced = !!edit || !!music?.url;
  const stickers = useReelStickers(realId, active, !!edit?.stickers?.some((x) => x.type === "poll" || x.type === "question"));
  const [prog, setProg] = useState(0);
  const caption: string = post.body ?? "";
  const longCaption = caption.length > 90 || caption.split("\n").length > 2;
  const sound = music?.title ? t("reels.sound", { title: [music.title, music.artist].filter(Boolean).join(" · ") }) : post.audioTitle ? t("reels.sound", { title: post.audioTitle }) : t("reels.originalSound", { name: a.displayName ?? a.username ?? "" });
  const followState: string | null = post.viewer?.follow ?? null;
  const ready = m && m.status === "ready";
  const popIcon = (name: string, icon: React.ReactNode) => { const p = pops[name]; return <span key={p?.k ?? 0} className={p ? (p.on ? "pop-in" : "pop-out") : undefined} style={{ display: "inline-grid" }}>{icon}</span>; };
  const side = (key: string, icon: string, label: string, onClick: () => void, opts: { count?: number; on?: boolean; fill?: boolean; tone?: string; extra?: React.ReactNode; popup?: "menu" | "dialog" } = {}) => (
    <button type="button" className={`reel-side-btn${opts.on ? ` on ${opts.tone ?? ""}` : ""}`} onClick={onClick} aria-label={label} aria-pressed={opts.on === undefined ? undefined : opts.on} aria-haspopup={opts.popup}>
      <span className="like-ic">{popIcon(key, <Icon name={icon} size={30} fill={opts.fill} />)}{opts.extra}</span>
      {opts.count !== undefined && <span className="reel-count">{fmtNum(opts.count, locale)}</span>}
    </button>
  );

  return (
    <section className="reel" data-reel data-index={index} aria-label={`${a.displayName ?? ""}${caption ? `: ${caption.slice(0, 80)}` : ""}`}>
      <div className="reel-stage">
        <div className="reel-media">
          {ready && near && advanced ? (<>
              <ReelStage src={m!.urls.mp4 ?? m!.urls.video ?? null} poster={m!.urls.poster} edit={edit} musicUrl={music?.url ?? null} playing={playing} muted={muted} onSoundBlocked={onSoundBlocked} onProgress={active ? setProg : undefined} renderSticker={stickers.render} />
              {active && <div className="reel-progress" aria-hidden="true"><i style={{ width: `${prog * 100}%` }} /></div>}
            </>)
            : ready && near ? <ReelVideo m={m!} playing={playing} muted={muted} active={active} onSoundBlocked={onSoundBlocked} />
            : ready && m!.urls.poster ? <img className={videoClass(m!)} src={m!.urls.poster} alt="" loading="lazy" />
            : <div className="reel-center"><span className="reel-text">{t("feed.processing")}</span></div>}
        </div>
        <button type="button" className={`reel-tap${advanced ? " under-stickers" : ""}`} onClick={onStage} aria-label={paused ? t("reels.play") : t("reels.pause")} title={t("reels.hint")} />
        <div className="reel-shade" aria-hidden="true" />
        {paused && active && <div className="reel-center" aria-hidden="true"><span className="reel-bigplay"><Icon name="play" size={40} fill /></span></div>}
        {hearts.map((k) => <span key={k} className="dt-heart" data-testid="reel-heart" aria-hidden="true"><Icon name="heart" fill size={110} /></span>)}
        <button type="button" className="reel-mute" onClick={onToggleMute} aria-label={muted ? t("reels.unmute") : t("reels.mute")} aria-pressed={muted}>
          <Icon name={muted ? "volume-off" : "volume"} size={20} />
        </button>

        <div className="reel-overlay">
          <div className="reel-info">
            <div className="reel-author">
              <Link to={`/u/${a.username}`} className="reel-author-link">
                <Avatar src={a.avatarUrl} name={a.displayName} size={38} userId={a.id} />
                <span className="reel-name ellipsis">{a.displayName}</span>
                <Verified type={a.verifiedType} />
                <PlanBadge plan={a.planKey} />
              </Link>
              {!mine && a.id && !followState && <button type="button" className="reel-follow" onClick={follow} aria-label={`${t("common.follow")} ${a.displayName ?? ""}`}>{t("common.follow")}</button>}
              {!mine && followState === "pending" && <span className="reel-small">{t("common.requested")}</span>}
            </div>
            {caption && (
              <div className={`reel-caption${expanded ? " open" : ""}`} dir="auto">
                <RichText text={expanded || !longCaption ? caption : `${caption.split("\n").slice(0, 2).join("\n").slice(0, 90).trimEnd()}…`} />
                {longCaption && <button type="button" className="reel-more" onClick={() => setExpanded((x) => !x)} aria-expanded={expanded}>{expanded ? t("postMenu.less") : t("common.more")}</button>}
              </div>
            )}
            <PostLinkButton link={post.link} overlay />
            <div className="reel-meta">
              <span className="row ellipsis" style={{ gap: 6 }} aria-label={sound}><Icon name="music" size={14} /><span className="ellipsis">{sound}</span></span>
              <span className="row" style={{ gap: 4 }} aria-label={`${fmtNum(post.counts?.views ?? 0, locale)} ${t("feed.views")}`}><Icon name="play" size={12} fill />{fmtNum(post.counts?.views ?? 0, locale)}</span>
            </div>
          </div>
          <div className="reel-side">
            {side("like", "heart", t("feed.like"), () => like(), { count: post.counts?.likes, on: liked, fill: liked, tone: "pink", extra: <Burst trigger={burst} /> })}
            <Link to={`/post/${realId}`} className="reel-side-btn" aria-label={t("feed.comment")}><Icon name="comment" size={30} /><span className="reel-count">{fmtNum(post.counts?.comments ?? 0, locale)}</span></Link>
            {side("share", "share", t("common.share"), menu.openShare, { count: post.counts?.shares ?? 0, popup: "dialog" })}
            {side("repost", "repost", t("feed.repost"), repost, { count: post.counts?.reposts, on: !!post.viewer?.reposted, tone: "green" })}
            {side("save", "bookmark", t("feed.save"), save, { on: !!post.viewer?.bookmarked, fill: !!post.viewer?.bookmarked, tone: "gold" })}
            {user && !mine && a.id && post.giftable && side("gift", "gift", t("gifts.send"), () => setGifting(true), { tone: "gold", popup: "dialog" })}
            {user && side("more", "more", t("postMenu.options"), menu.openMenu, { popup: "menu" })}
          </div>
        </div>
      </div>
      {menu.node}
      {gifting && a.id && <GiftPicker receiverId={a.id} receiverName={a.displayName} postId={realId} onClose={() => setGifting(false)} />}
      {stickers.sheet}
    </section>
  );
});

/** Reels: فيديو عمودي يملأ الشاشة، يعمل المقطع الظاهر فقط، والمقطع التالي يُحمَّل مسبقاً — مثل التطبيق */
export default function Reels() {
  const { t } = useI18n();
  const { user } = useAuth();
  const [items, setItems] = useState<Post[]>([]);
  const [page, setPage] = useState<number | null>(0);
  const [state, setState] = useState<"loading" | "ready" | "error" | "more">("loading");
  const [error, setError] = useState<unknown>(null);
  const [active, setActive] = useState(0);
  const [muted, setMuted] = useState(false);
  const [visible, setVisible] = useState(() => !document.hidden);
  const [creating, setCreating] = useState(false);
  const [pauseKey, setPauseKey] = useState(0);
  const scroller = useRef<HTMLDivElement>(null);
  // ‎/reels?start=<id> يفتح ريلاً بعينه أولاً، و?draft=<id> يفتح مسودة في المحرر
  const [params, setParams] = useSearchParams();
  const start = params.get("start");
  const [editor, setEditor] = useState<{ draft?: string } | null>(() => (params.get("draft") ? { draft: params.get("draft")! } : null));

  const load = useCallback(async (p: number) => {
    if (p) setState("more");
    try {
      const [r, first] = await Promise.all([
        api<{ items: Post[]; nextPage: number | null }>("/feed/reels", { query: { page: p } }),
        !p && start ? api<{ post: Post }>(`/posts/${start}`).then((x) => (x.post.type === "reel" ? x.post : null), () => null) : Promise.resolve(null),
      ]);
      setItems((x) => (p ? [...x, ...r.items.filter((i) => !x.some((y) => y.id === i.id))] : first ? [first, ...r.items.filter((i) => (i.postId ?? i.id) !== first.id)] : r.items));
      setPage(r.nextPage); setState("ready");
    } catch (e) { setError(e); setState("error"); }
  }, [start]);
  useEffect(() => { void load(0); }, [load]);
  // ضغطتان على زر الريلز: إيقاف المقطع الحالي وصوته، ثم العودة إلى البداية بمقاطع جديدة
  const [refreshing, setRefreshing] = useState(false);
  useTabRefresh("/reels", async () => {
    if (refreshing || state === "loading") return;
    setRefreshing(true); pauseAllMedia();
    try { scroller.current?.scrollTo({ top: 0 }); setActive(0); await load(0); } finally { setRefreshing(false); }
  });
  // تعثّر التحميل بسبب الشبكة؟ يُعاد تلقائياً حين يعود الاتصال (من حيث توقف)
  const stalled = state === "error" && isTransientError(error);
  const hasItems = items.length > 0;
  useEffect(() => (stalled ? onReconnected(() => { if (hasItems && page != null) void load(page); else { setState("loading"); void load(0); } }) : undefined), [stalled, hasItems, page, load]);
  // الصفحة التالية قبل الوصول إلى آخر ريل بثلاثة
  useEffect(() => { if (state === "ready" && page != null && active >= items.length - 3) void load(page); }, [active, items.length, page, state, load]);
  // التبويب في الخلفية: يتوقف المقطع ولا يُحتسب وقت مشاهدة
  useEffect(() => { const on = () => setVisible(!document.hidden); document.addEventListener("visibilitychange", on); return () => document.removeEventListener("visibilitychange", on); }, []);
  // أغلفة المقاطع القادمة تُجلب مسبقاً ليظهر الريل التالي فوراً
  useEffect(() => {
    for (const p of items.slice(active + 2, active + 5)) { const u = p.media?.[0]?.urls?.poster; if (u) { const img = new Image(); img.src = u; } }
  }, [active, items]);
  // الريل الظاهر هو الذي يغطي 60% من مساحة العرض على الأقل
  useEffect(() => {
    const root = scroller.current;
    if (!root) return;
    const ob = new IntersectionObserver((es) => { for (const e of es) if (e.isIntersecting && e.intersectionRatio >= 0.6) setActive(Number((e.target as HTMLElement).dataset.index)); }, { root, threshold: [0.6] });
    root.querySelectorAll<HTMLElement>("[data-reel]").forEach((el) => ob.observe(el));
    return () => ob.disconnect();
  }, [items.length, state]);

  const go = useCallback((i: number) => {
    const root = scroller.current;
    const el = root?.querySelector<HTMLElement>(`[data-index="${i}"]`);
    if (root && el) root.scrollTo({ top: el.offsetTop, behavior: isReduced() ? "auto" : "smooth" });
  }, []);
  // لوحة المفاتيح: الأسهم للتنقل، المسافة للإيقاف، M لكتم الصوت (لا تعمل أثناء الكتابة أو مع نافذة مفتوحة)
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || el.closest("input, textarea, select, [contenteditable=true]") || document.querySelector(".sheet-backdrop, .modal-backdrop")) return;
      if (e.key === "ArrowDown" || e.key === "PageDown") { e.preventDefault(); go(Math.min(active + 1, items.length - 1)); }
      else if (e.key === "ArrowUp" || e.key === "PageUp") { e.preventDefault(); go(Math.max(active - 1, 0)); }
      else if (e.key === "m" || e.key === "M") setMuted((x) => !x);
      else if (e.key === " " && !el.closest("button, a")) { e.preventDefault(); setPauseKey((x) => x + 1); }
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [active, items.length, go]);

  const update = useCallback((id: string, fn: (p: Post) => Post) => setItems((xs) => xs.map((x) => (x.id === id ? fn(x) : x))), []);
  const remove = useCallback((id: string) => setItems((xs) => xs.filter((x) => x.id !== id)), []);
  const hideAuthor = useCallback((aid: string) => setItems((xs) => xs.filter((x) => x.author?.id !== aid)), []);
  const toggleMute = useCallback(() => setMuted((x) => !x), []);
  const soundBlocked = useCallback(() => setMuted(true), []);
  // ما ينشره المستخدم يظهر أولاً (قائمة الريلز من الخادم لا تعرض ريلز صاحب الحساب)
  const posted = (p: Post) => { setCreating(false); setItems((xs) => [p, ...xs.filter((x) => x.id !== p.id)]); setActive(0); scroller.current?.scrollTo({ top: 0 }); };

  return (
    <main className="reels-page">
      {refreshing && <div className="tab-refreshing tab-refreshing-float" role="status" data-testid="tab-refreshing"><Spinner /></div>}
      <div className="reels-bar">
        <h1 className="h3">{t("nav.reels")}</h1>
        <span className="reels-keys faint xs" aria-hidden="true">{t("reels.keys")}</span>
        <div className="row" style={{ gap: 4 }}>
          {items.length > 1 && <>
            <button className="icon-btn reels-step" onClick={() => go(Math.max(active - 1, 0))} disabled={active === 0} aria-label={t("reels.prev")} aria-keyshortcuts="ArrowUp"><Icon name="arrow" size={18} /></button>
            <button className="icon-btn reels-step" onClick={() => go(Math.min(active + 1, items.length - 1))} disabled={active >= items.length - 1} aria-label={t("reels.next")} aria-keyshortcuts="ArrowDown"><Icon name="chevron" size={18} /></button>
          </>}
          {user && <button className="btn btn-sm" onClick={() => setCreating(true)} data-testid="reel-quick">{t("reels.create")}</button>}
          {user && <button className="btn btn-primary btn-sm" onClick={() => setEditor({})} data-testid="open-reel-editor"><Icon name="spark" size={16} />{t("re.title")}</button>}
        </div>
      </div>
      {state === "loading" ? <div className="reels-state"><Spinner /></div>
        : state === "error" && !items.length ? <div className="reels-state"><ErrorState error={error} onRetry={() => { setState("loading"); void load(0); }} /></div>
        : !items.length ? <div className="reels-state"><Empty icon="reels" title={t("feed.emptyDiscover")} action={user ? <button className="btn btn-primary btn-sm" onClick={() => setCreating(true)}>{t("reels.create")}</button> : undefined} /></div>
        : (
          <div className="reels-scroll" ref={scroller}>
            {items.map((p, i) => (
              <Reel key={p.id} post={p} index={i} active={i === active} near={Math.abs(i - active) <= 1} muted={muted} visible={visible && !creating && !editor}
                onToggleMute={toggleMute} onSoundBlocked={soundBlocked} update={update} remove={remove} hideAuthor={hideAuthor} pauseKey={pauseKey} />
            ))}
            {state === "more" && <div className="reels-more"><Spinner /></div>}
            {state === "error" && <div className="reels-more"><button className="btn btn-sm" onClick={() => page != null && load(page)}>{t("common.retry")}</button></div>}
          </div>
        )}
      {editor && <ReelEditor draftId={editor.draft} onClose={() => { setEditor(null); if (params.get("draft")) { params.delete("draft"); setParams(params, { replace: true }); } }} onPublished={(p) => posted(p as Post)} />}
      {creating && <Modal title={t("reels.create")} onClose={() => setCreating(false)}><Composer reel onPosted={posted} /></Modal>}
    </main>
  );
}
