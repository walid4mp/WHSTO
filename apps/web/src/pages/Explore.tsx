import { useEffect, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { useI18n } from "../lib/i18n";
import { useAuth } from "../lib/auth";
import { api } from "../lib/api";
import Feed from "../components/Feed";
import Composer from "../components/Composer";
import type { Post } from "../components/Post";
import { Async, Empty, Tabs, UserLine, useAsync } from "../components/ui";
import { Icon } from "../components/Icon";

export default function Explore() {
  const { t } = useI18n();
  const { user } = useAuth();
  const [sp, setSp] = useSearchParams();
  const [q, setQ] = useState(sp.get("q") ?? "");
  const [tab, setTab] = useState<"people" | "posts">("people");
  const term = sp.get("q") ?? "";
  useEffect(() => { const h = setTimeout(() => setSp(q.trim() ? { q: q.trim() } : {}, { replace: true }), 350); return () => clearTimeout(h); }, [q]); // eslint-disable-line react-hooks/exhaustive-deps
  const people = useAsync(() => (term && tab === "people" ? api<{ items: any[] }>("/search/users", { query: { q: term } }) : Promise.resolve({ items: [] })), [term, tab]);
  const tags = useAsync(() => api<{ items: Array<{ tag: string; recent: number }> }>("/hashtags/trending"), []);
  const sugg = useAsync(() => (user ? api<{ items: any[] }>("/suggestions/users") : Promise.resolve({ items: [] })), [user?.id]);
  return (
    <main className="page">
      <div className="row" style={{ position: "relative", marginBottom: 16 }}>
        <span style={{ position: "absolute", insetInlineStart: 14, color: "var(--text-3)" }}><Icon name="search" size={20} /></span>
        <input className="input" style={{ paddingInlineStart: 44 }} type="search" placeholder={t("explore.placeholder")} value={q} onChange={(e) => setQ(e.target.value)} aria-label={t("common.search")} autoFocus />
      </div>
      {term ? (<>
        <Tabs value={tab} onChange={setTab} items={[["people", t("explore.people")], ["posts", t("explore.posts")]]} />
        {tab === "people" ? <Async s={people}>{(d) => d.items.length ? <div className="stack">{d.items.map((u) => <div key={u.id} className="card row"><UserLine u={u} /></div>)}</div> : <Empty icon="search" title={t("explore.noResults")} />}</Async>
          : <Feed path="/search/posts" query={{ q: term }} emptyTitle={t("explore.noResults")} />}
      </>) : (<>
        <h2 className="h3" style={{ marginBottom: 12 }}>{t("explore.trendingTags")}</h2>
        <Async s={tags}>{(d) => d.items.length ? <div className="row wrap" style={{ marginBottom: 24 }}>{d.items.map((h) => <Link key={h.tag} to={`/tag/${encodeURIComponent(h.tag)}`} className="chip" style={{ display: "inline-flex", alignItems: "center" }}>#{h.tag}</Link>)}</div> : <Empty icon="hash" title={t("common.empty")} />}</Async>
        {user && <><h2 className="h3" style={{ margin: "8px 0 12px" }}>{t("explore.suggested")}</h2>
          <Async s={sugg}>{(d) => d.items.length ? <div className="stack">{d.items.map((u) => <div key={u.id} className="card row"><UserLine u={u} sub={u.reason === "followed_by_people_you_follow" || u.reason === "popular" ? t(`explore.reasons.${u.reason}`) : undefined} /></div>)}</div> : <Empty icon="users" title={t("common.empty")} />}</Async></>}
      </>)}
    </main>
  );
}
export function TagPage() {
  const { tag } = useParams();
  const { t } = useI18n();
  return <main className="page"><h1 className="h2" style={{ marginBottom: 16 }}>#{tag}</h1><Feed path={`/hashtags/${encodeURIComponent(tag!)}/posts`} emptyTitle={t("common.empty")} /></main>;
}
export function Reels() {
  const { t } = useI18n();
  const { user } = useAuth();
  // نشر ريل من الموقع كما في التطبيق: فيديو واحد حتى 3 دقائق. قائمة الريلز لا تعرض ريلز صاحب الحساب،
  // لذا يظهر ما نشره للتو في أعلاها (كما في الصفحة الرئيسية)
  const [mine, setMine] = useState<Post[]>([]);
  return <main className="page"><div className="page-head"><h1 className="h2">{t("nav.reels")}</h1></div>{user && <Composer reel onPosted={(p) => setMine((m) => [p, ...m])} />}<Feed path="/feed/reels" prepend={mine} emptyTitle={t("feed.emptyDiscover")} /></main>;
}
