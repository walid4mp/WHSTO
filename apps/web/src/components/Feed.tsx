import { useCallback, useEffect, useRef, useState } from "react";
import { api, isTransientError, onReconnected } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { PostCard, type Post } from "./Post";
import { Empty, ErrorState, Loading, Spinner } from "./ui";

/** قائمة منشورات مع ترقيم بالمؤشر وتحميل تلقائي عند التمرير وحالات التحميل/الفراغ/الخطأ */
export default function Feed({ path, query, emptyTitle, emptySub, prepend }: { path: string; query?: Record<string, string>; emptyTitle: string; emptySub?: string; prepend?: Post[] }) {
  const { t } = useI18n();
  const [items, setItems] = useState<Post[]>([]);
  // الخلاصات الزمنية تُرجع nextCursor، والمرتّبة (الاستكشاف و Reels) تُرجع nextPage
  const [cursor, setCursor] = useState<{ cursor?: string; page?: number } | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error" | "more">("loading");
  const [error, setError] = useState<unknown>(null);
  // بداية آخر دفعة محمّلة: عناصرها تظهر بتتابع يبدأ من 0 (العناصر الأقدم ظهرت من قبل)
  const [batchStart, setBatchStart] = useState(0);
  const count = useRef(0);
  useEffect(() => { count.current = items.length; }, [items]);
  const sentinel = useRef<HTMLDivElement>(null);
  const key = path + JSON.stringify(query ?? {});
  const load = useCallback(async (c: { cursor?: string; page?: number } | null) => {
    setState(c ? "more" : "loading");
    try {
      const r = await api<{ items: Post[]; nextCursor?: string | null; nextPage?: number | null }>(path, { query: { ...query, cursor: c?.cursor, page: c?.page } });
      setBatchStart(c ? count.current : 0);
      setItems((x) => (c ? [...x, ...r.items.filter((i) => !x.some((y) => y.id === i.id))] : r.items));
      setCursor(r.nextCursor ? { cursor: r.nextCursor } : r.nextPage != null ? { page: r.nextPage } : null); setState("ready");
    } catch (e) { setError(e); setState("error"); }
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setItems([]); load(null); }, [load]);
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
  const pre = (prepend ?? []).filter((p) => !items.some((i) => i.id === p.id));
  const all = [...pre, ...items];
  if (state === "loading") return <Loading />;
  if (state === "error" && !items.length) return <ErrorState error={error} onRetry={() => load(null)} />;
  if (!all.length) return <Empty icon="inbox" title={emptyTitle} sub={emptySub} />;
  return (
    <div>
      {all.map((p, i) => <PostCard key={p.id} post={p} compact appear={Math.max(0, i - pre.length - batchStart)} onRemoved={(id) => setItems((x) => x.filter((i) => i.id !== id))} />)}
      <div ref={sentinel} style={{ height: 1 }} />
      {state === "more" && <div className="state"><Spinner /></div>}
      {state === "error" && <ErrorState error={error} onRetry={() => load(cursor)} />}
      {cursor && state === "ready" && <div style={{ textAlign: "center", marginTop: 16 }}><button className="btn btn-ghost" onClick={() => load(cursor)}>{t("common.loadMore")}</button></div>}
    </div>
  );
}
