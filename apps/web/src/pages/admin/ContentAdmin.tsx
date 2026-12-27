import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../../lib/api";
import { errorText } from "../../lib/errors";
import { useI18n } from "../../lib/i18n";
import { fmtDate, fmtNum } from "../../lib/format";
import { Async, Empty, ErrorState, Loading, Tabs, UserLine, useAsync, useToast } from "../../components/ui";
import { Head, useReason, type Perm, type UC } from "./shared";

type Kind = "post" | "reel" | "story" | "comment" | "community";
type Item = { id: string; type: string; status: "active" | "removed"; text: string; createdAt: string; owner: UC | null; openReports: number; stats: Record<string, number>; postId?: string };
type Tag = { id: string; tag: string; postCount: number; isBlocked: boolean };

/** إدارة المحتوى: المنشورات، الريلز، القصص، التعليقات، المجموعات، والوسوم — إزالة واستعادة بسبب مُسجَّل */
export default function ContentAdmin({ can }: { can: (p: Perm) => boolean }) {
  const { t } = useI18n();
  const [tab, setTab] = useState<Kind | "hashtags">("post");
  return (
    <div className="stack" data-testid="content-admin">
      <Head title={t("cadm.title")} />
      <Tabs value={tab} onChange={setTab} items={[["post", t("cadm.k.post")], ["reel", t("cadm.k.reel")], ["story", t("cadm.k.story")], ["comment", t("cadm.k.comment")], ["community", t("cadm.k.community")], ["hashtags", t("cadm.k.hashtags")]]} />
      {tab === "hashtags" ? <Hashtags can={can} /> : <ContentList key={tab} kind={tab} can={can} />}
    </div>
  );
}

function ContentList({ kind, can }: { kind: Kind; can: (p: Perm) => boolean }) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const { ask, el } = useReason();
  const [q, setQ] = useState(""); const [author, setAuthor] = useState(""); const [status, setStatus] = useState<"all" | "active" | "removed">("all");
  const [filters, setFilters] = useState({ q: "", author: "" });
  const [items, setItems] = useState<Item[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [st, setSt] = useState<{ loading: boolean; error: unknown }>({ loading: true, error: null });
  const load = async (before?: string | null) => {
    setSt({ loading: true, error: null });
    try {
      const r = await api<{ items: Item[]; nextBefore: string | null }>("/admin/content", { query: { type: kind, status, q: filters.q || undefined, author: filters.author || undefined, before: before ?? undefined } });
      setItems((x) => before ? [...x, ...r.items] : r.items); setNext(r.nextBefore); setSt({ loading: false, error: null });
    } catch (e) { setSt({ loading: false, error: e }); }
  };
  useEffect(() => { load(); }, [status, filters]); // eslint-disable-line react-hooks/exhaustive-deps
  const act = async (it: Item, action: "remove" | "restore") => {
    const reason = await ask(t(`cadm.${action}`)); if (!reason) return;
    try { await api(`/admin/content/${kind}/${it.id}/${action}`, { body: { reason } }); toast(t("common.saved")); setItems((x) => x.map((y) => y.id === it.id ? { ...y, status: action === "remove" ? "removed" : "active" } : y)); }
    catch (e) { toast(errorText(e, t)); }
  };
  const link = (it: Item) => kind === "comment" ? `/post/${it.postId}` : kind === "community" ? null : kind === "story" ? null : `/post/${it.id}`;
  return (
    <>
      <form className="row" style={{ gap: 8, flexWrap: "wrap" }} onSubmit={(e) => { e.preventDefault(); setFilters({ q: q.trim(), author: author.trim() }); }}>
        {kind !== "story" && <input className="input grow" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("cadm.search")} aria-label={t("cadm.search")} data-testid="cadm-q" />}
        <input className="input" style={{ width: 180 }} value={author} onChange={(e) => setAuthor(e.target.value)} placeholder={t("cadm.author")} aria-label={t("cadm.author")} data-testid="cadm-author" />
        <select className="input" style={{ width: 140 }} value={status} onChange={(e) => setStatus(e.target.value as typeof status)} data-testid="cadm-status">{(["all", "active", "removed"] as const).map((s) => <option key={s} value={s}>{t(`cadm.s.${s}`)}</option>)}</select>
        <button className="btn btn-ghost">{t("common.search")}</button>
      </form>
      {st.error ? <ErrorState error={st.error} onRetry={() => load()} /> : items.length === 0 && st.loading ? <Loading /> : items.length === 0 ? <Empty icon="image" title={t("common.empty")} /> : (
        <div className="stack-1">{items.map((it) => {
          const href = link(it);
          return (
            <div key={it.id} className="card stack-1" data-testid="cadm-item">
              <div className="row between" style={{ gap: 8, flexWrap: "wrap" }}>
                {it.owner ? <Link to={`/admin/users/${it.owner.id}`}><UserLine u={it.owner} sub={fmtDate(it.createdAt, locale)} /></Link> : <span className="xs faint">{fmtDate(it.createdAt, locale)}</span>}
                <div className="row" style={{ gap: 6 }}>
                  {it.openReports > 0 && <Link className="badge badge-danger" to="/admin/reports">{t("cadm.reports", { n: it.openReports })}</Link>}
                  <span className={`badge ${it.status === "active" ? "badge-success" : "badge-danger"}`} data-testid="cadm-st">{t(`cadm.s.${it.status}`)}</span>
                </div>
              </div>
              <div className="small" dir="auto" style={{ whiteSpace: "pre-wrap" }}>{it.text || <span className="faint">({t(`cadm.k.${kind}`)})</span>}</div>
              <div className="row between" style={{ gap: 8, flexWrap: "wrap" }}>
                <span className="xs faint">{Object.entries(it.stats).filter(([k]) => k !== "featured").map(([k, v]) => `${t(`cadm.stat.${k}`)}: ${fmtNum(v, locale)}`).join(" · ")}</span>
                <div className="row" style={{ gap: 6 }}>
                  {href && <Link className="btn btn-ghost btn-sm" to={href} target="_blank">{t("cadm.open")}</Link>}
                  {can("content.moderate") && (it.status === "active"
                    ? <button className="btn btn-danger btn-sm" onClick={() => act(it, "remove")} data-testid="cadm-remove">{t("cadm.remove")}</button>
                    : <button className="btn btn-primary btn-sm" onClick={() => act(it, "restore")} data-testid="cadm-restore">{t("cadm.restore")}</button>)}
                </div>
              </div>
            </div>
          );
        })}</div>
      )}
      {next && <button className="btn btn-ghost btn-sm" disabled={st.loading} onClick={() => load(next)}>{t("common.loadMore")}</button>}
      {el}
    </>
  );
}

function Hashtags({ can }: { can: (p: Perm) => boolean }) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const { ask, el } = useReason();
  const [q, setQ] = useState(""); const [query, setQuery] = useState(""); const [blocked, setBlocked] = useState("");
  const s = useAsync(() => api<{ items: Tag[] }>("/admin/hashtags", { query: { q: query || undefined, blocked: blocked || undefined } }), [query, blocked]);
  const toggle = async (h: Tag) => {
    const reason = await ask(t(h.isBlocked ? "cadm.unblock" : "cadm.block")); if (!reason) return;
    try { await api(`/admin/hashtags/${h.id}`, { body: { blocked: !h.isBlocked, reason } }); toast(t("common.saved")); s.reload(); } catch (e) { toast(errorText(e, t)); }
  };
  return (
    <>
      <p className="xs faint" style={{ margin: 0 }}>{t("cadm.tagsNote")}</p>
      <form className="row" style={{ gap: 8 }} onSubmit={(e) => { e.preventDefault(); setQuery(q.trim()); }}>
        <input className="input grow" value={q} onChange={(e) => setQ(e.target.value)} placeholder="#" aria-label={t("cadm.k.hashtags")} data-testid="cadm-tag-q" />
        <select className="input" style={{ width: 140 }} value={blocked} onChange={(e) => setBlocked(e.target.value)}><option value="">{t("cadm.s.all")}</option><option value="1">{t("cadm.blocked")}</option><option value="0">{t("cadm.s.active")}</option></select>
        <button className="btn btn-ghost">{t("common.search")}</button>
      </form>
      <Async s={s}>{(d) => d.items.length === 0 ? <Empty icon="search" title={t("common.empty")} /> : (
        <div className="table-wrap"><table className="table small"><thead><tr><th>#</th><th>{t("cadm.stat.posts")}</th><th>{t("common.status")}</th><th /></tr></thead>
          <tbody>{d.items.map((h) => <tr key={h.id} data-testid="cadm-tag">
            <td dir="auto"><Link to={`/tag/${encodeURIComponent(h.tag)}`} target="_blank">#{h.tag}</Link></td><td>{fmtNum(h.postCount, locale)}</td>
            <td><span className={`badge ${h.isBlocked ? "badge-danger" : "badge-success"}`}>{h.isBlocked ? t("cadm.blocked") : t("cadm.s.active")}</span></td>
            <td>{can("content.moderate") && <button className={`btn btn-sm ${h.isBlocked ? "btn-ghost" : "btn-danger"}`} onClick={() => toggle(h)} data-testid="cadm-tag-toggle">{h.isBlocked ? t("cadm.unblock") : t("cadm.block")}</button>}</td></tr>)}</tbody></table></div>
      )}</Async>
      {el}
    </>
  );
}
