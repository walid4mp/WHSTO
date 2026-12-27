import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { api, isTransientError, onReconnected } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { FeedAutoplayCtx, PostCard, type Post } from "./Post";
import { isPureRepost } from "./PostMenu";
import { Empty, ErrorState, Loading, Spinner } from "./ui";
import { useTabRefresh } from "../lib/tabRefresh";
import { isReduced } from "../lib/motion";
import { Icon } from "./Icon";
import { stagger } from "./motion";

/** مربع منشور في شبكة (الصور والريلز في الملف الشخصي، والمحفوظات): الصورة أو الغلاف، أو أول النص */
export function GridCell({ post, index, pinned, onMenu }: { post: Post; index?: number; pinned?: boolean; onMenu?: () => void }) {
  const { t } = useI18n();
  const repost = isPureRepost(post);
  const src: Post = repost ? post.repostOf : post;
  if (repost && src?.unavailable) {
    return <div className="grid-cell text appear" style={stagger(index ?? 0)}><Icon name="repost" size={18} /><span className="faint xs">{t("postMenu.origUnavailable")}</span></div>;
  }
  const m = src.media?.[0];
  const thumb: string | undefined = m?.urls?.poster ?? m?.urls?.sm ?? m?.urls?.md;
  const label = `${repost ? `${t("feed.repost")}: ` : ""}${src.body?.slice(0, 60) || src.poll?.question || t("share.sharedPost")}`;
  return (
    <div className="grid-cell appear" style={stagger(index ?? 0)}>
      <Link to={`/post/${src.postId ?? src.id}`} className="grid-link" aria-label={label}>
        {thumb ? <img src={thumb} alt="" loading="lazy" /> : <span className="grid-text" dir="auto">{src.body || src.poll?.question || ""}</span>}
      </Link>
      {m?.kind === "video" && <span className="grid-ic end" aria-hidden="true"><Icon name="reels" size={16} /></span>}
      {(src.media?.length ?? 0) > 1 && <span className="grid-ic start" aria-hidden="true"><Icon name="layers" size={16} /></span>}
      {repost && <span className="grid-tag" aria-hidden="true"><Icon name="repost" size={12} /><span className="ellipsis">{src.author?.displayName}</span></span>}
      {pinned && <span className="grid-pin" aria-label={t("postMenu.pinned")}><Icon name="pin" size={13} /></span>}
      {onMenu && <button type="button" className="grid-more" onClick={onMenu} aria-label={t("postMenu.options")}><Icon name="more" size={18} /></button>}
    </div>
  );
}

type FeedProps = {
  /** مفتاح القسم في شريط التنقل: الضغط مرتين عليه يعيد الخلاصة إلى الأعلى ويجلب الجديد */
  tab?: string;
  path: string; query?: Record<string, string>; emptyTitle: string; emptySub?: string; emptyIcon?: string; prepend?: Post[];
  /** شارة «مثبّت» والمنشورات المثبتة (يرسلها الخادم مع الصفحة الأولى من «الكل» في الملف الشخصي) */
  showPinned?: boolean;
  /** شبكة مربعات بدل البطاقات (تبويبا الصور والريلز) */
  grid?: boolean;
};

/** قائمة منشورات مع ترقيم بالمؤشر وتحميل تلقائي عند التمرير وحالات التحميل/الفراغ/الخطأ */
export default function Feed({ path, query, emptyTitle, emptySub, emptyIcon = "inbox", prepend, showPinned, grid, tab }: FeedProps) {
  const { t } = useI18n();
  const [items, setItems] = useState<Post[]>([]);
  const [pinned, setPinned] = useState<Post[]>([]);
  // الخلاصات الزمنية تُرجع nextCursor، والمرتّبة (الاستكشاف و Reels) تُرجع nextPage
  const [cursor, setCursor] = useState<{ cursor?: string; page?: number } | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error" | "more" | "refresh">("loading");
  const [error, setError] = useState<unknown>(null);
  // بداية آخر دفعة محمّلة: عناصرها تظهر بتتابع يبدأ من 0 (العناصر الأقدم ظهرت من قبل)
  const [batchStart, setBatchStart] = useState(0);
  const count = useRef(0);
  useEffect(() => { count.current = items.length; }, [items]);
  const sentinel = useRef<HTMLDivElement>(null);
  const key = path + JSON.stringify(query ?? {});
  const load = useCallback(async (c: { cursor?: string; page?: number } | null, mode: "loading" | "refresh" = "loading") => {
    setState(c ? "more" : mode);
    try {
      const r = await api<{ items: Post[]; nextCursor?: string | null; nextPage?: number | null; pinned?: Post[] }>(path, { query: { ...query, cursor: c?.cursor, page: c?.page } });
      setBatchStart(c ? count.current : 0);
      setItems((x) => (c ? [...x, ...r.items.filter((i) => !x.some((y) => y.id === i.id))] : r.items));
      if (!c) setPinned(r.pinned ?? []);
      setCursor(r.nextCursor ? { cursor: r.nextCursor } : r.nextPage != null ? { page: r.nextPage } : null); setState("ready");
    } catch (e) { setError(e); setState("error"); }
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setItems([]); setPinned([]); load(null); }, [load]);
  // ضغطتان على زر القسم: العودة إلى الأعلى وجلب الجديد دون تفريغ ما يُعرض (ولا طلب ثانٍ أثناء الأول)
  useTabRefresh(tab, async () => {
    if (state === "loading" || state === "refresh") return;
    window.scrollTo({ top: 0, behavior: isReduced() ? "auto" : "smooth" });
    await load(null, "refresh");
  });
  // تعثّرت الخلاصة بسبب الشبكة؟ تُعاد تلقائياً حين يعود الاتصال (من حيث توقفت)
  const stalled = state === "error" && isTransientError(error);
  const hasItems = items.length > 0;
  useEffect(() => (stalled ? onReconnected(() => { void load(hasItems ? cursor : null); }) : undefined), [stalled, hasItems, cursor, load]);
  useEffect(() => {
    const el = sentinel.current;
    if (!el) return;
    const ob = new IntersectionObserver(([e]) => { if (e.isIntersecting && cursor && state === "ready") load(cursor); }, { rootMargin: "600px" });
    ob.observe(el);
    return () => ob.disconnect();
  }, [cursor, state, load]);
  const remove = useCallback((id: string) => { setItems((x) => x.filter((i) => i.id !== id)); setPinned((x) => x.filter((i) => i.id !== id)); }, []);
  // حظر أو كتم: تختفي منشورات المؤلف وإعادات نشر منشوراته من القائمة الحالية فوراً
  const hideAuthor = useCallback((aid: string) => {
    const keep = (p: Post) => p.author?.id !== aid && p.repostOf?.author?.id !== aid;
    setItems((x) => x.filter(keep)); setPinned((x) => x.filter(keep));
  }, []);
  const shownPinned = showPinned ? pinned : [];
  const pre = [...(prepend ?? []), ...shownPinned].filter((p) => !items.some((i) => i.id === p.id));
  const all = [...pre, ...items];
  const pinnedIds = new Set(shownPinned.map((p) => p.id));
  if (state === "loading") return <Loading />;
  if (state === "error" && !items.length) return <ErrorState error={error} onRetry={() => load(null)} />;
  if (!all.length) return <Empty icon={emptyIcon} title={emptyTitle} sub={emptySub} />;
  return (
    <div>
      {state === "refresh" && <div className="tab-refreshing" role="status" aria-label={t("common.loading")} data-testid="tab-refreshing"><Spinner /></div>}
      {grid
        ? <div className="post-grid">{all.map((p, i) => <GridCell key={p.id} post={p} index={Math.max(0, i - pre.length - batchStart)} pinned={pinnedIds.has(p.id)} />)}</div>
        : all.map((p, i) => <FeedAutoplayCtx.Provider key={p.id} value><PostCard post={p} compact showPinned={showPinned} appear={Math.max(0, i - pre.length - batchStart)} onRemoved={remove} onAuthorHidden={hideAuthor} /></FeedAutoplayCtx.Provider>)}
      <div ref={sentinel} style={{ height: 1 }} />
      {state === "more" && <div className="state"><Spinner /></div>}
      {state === "error" && <ErrorState error={error} onRetry={() => load(cursor)} />}
      {cursor && state === "ready" && <div style={{ textAlign: "center", marginTop: 16 }}><button className="btn btn-ghost" onClick={() => load(cursor)}>{t("common.loadMore")}</button></div>}
    </div>
  );
}
