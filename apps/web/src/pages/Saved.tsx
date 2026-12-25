import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { SavedMessages } from "../components/chat/Threads";
import { api } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { errorText } from "../lib/errors";
import { GridCell } from "../components/Feed";
import type { Post } from "../components/Post";
import { ActionSheet, Empty, ErrorState, Field, Loading, Modal, Spinner, useAsync, useToast, type SheetAction } from "../components/ui";
import { Icon } from "../components/Icon";

type Collection = { id: string; name: string; count: number };
type List = { items: Post[]; cursor: string | null; state: "loading" | "ready" | "error" | "more"; error?: unknown };

/** المحفوظات: كل ما حفظه المستخدم، مع مجموعات لتنظيمه (نقل، إزالة، إنشاء مجموعة، حذفها) — كله من الخادم، مثل التطبيق */
export default function Saved() {
  const { t } = useI18n();
  const toast = useToast();
  const nav = useNavigate();
  const cols = useAsync(() => api<{ items: Collection[] }>("/me/collections"), []);
  // المحفوظات قسمان: المنشورات والرسائل
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab") === "messages" ? "messages" : "posts";
  const [col, setCol] = useState<string | null>(null);
  const [list, setList] = useState<List>({ items: [], cursor: null, state: "loading" });
  const [menuFor, setMenuFor] = useState<Post | null>(null);
  const [moveFor, setMoveFor] = useState<Post | null>(null);
  const [creating, setCreating] = useState<null | { forPost?: Post }>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const sentinel = useRef<HTMLDivElement>(null);

  const load = useCallback(async (cursor: string | null) => {
    setList((x) => ({ ...x, state: cursor ? "more" : "loading", ...(cursor ? {} : { items: [] }) }));
    try {
      const r = await api<{ items: Post[]; nextCursor: string | null }>("/me/bookmarks", { query: { collectionId: col ?? undefined, cursor: cursor ?? undefined } });
      setList((x) => ({ items: cursor ? [...x.items, ...r.items.filter((i) => !x.items.some((y) => y.id === i.id))] : r.items, cursor: r.nextCursor, state: "ready" }));
    } catch (e) { setList((x) => ({ ...x, state: "error", error: e })); }
  }, [col]);
  useEffect(() => { void load(null); }, [load]);
  useEffect(() => {
    const el = sentinel.current;
    if (!el) return;
    const ob = new IntersectionObserver(([e]) => { if (e.isIntersecting && list.cursor && list.state === "ready") void load(list.cursor); }, { rootMargin: "400px" });
    ob.observe(el);
    return () => ob.disconnect();
  }, [list.cursor, list.state, load]);

  const collections = cols.data?.items ?? [];
  const current = collections.find((c) => c.id === col);
  const drop = (id: string) => setList((x) => ({ ...x, items: x.items.filter((i) => i.id !== id) }));

  const unsave = async (p: Post) => {
    try { await api(`/posts/${p.id}/bookmark`, { method: "DELETE" }); drop(p.id); toast(t("saved.removed")); cols.reload(); }
    catch (e) { toast(errorText(e, t)); }
  };
  const moveTo = async (p: Post, target: Collection | null) => {
    try {
      await api(`/posts/${p.id}/bookmark`, { body: target ? { collectionId: target.id } : {} });
      toast(t("saved.moved", { name: target?.name ?? t("saved.noCollection") }));
      // داخل مجموعة: ما نُقل إلى غيرها يختفي من العرض الحالي
      if (col && target?.id !== col) drop(p.id);
      cols.reload();
    } catch (e) { toast(errorText(e, t)); }
  };
  const create = async () => {
    const n = name.trim();
    if (!n || busy) return;
    setBusy(true);
    try {
      const r = await api<{ collection: Collection }>("/me/collections", { body: { name: n } });
      const forPost = creating?.forPost;
      setCreating(null); setName("");
      cols.reload();
      if (forPost) await moveTo(forPost, { ...r.collection, count: 0 });
      else setCol(r.collection.id);
    } catch (e) { toast(errorText(e, t)); } finally { setBusy(false); }
  };
  const removeCollection = async () => {
    if (!current || !window.confirm(`${t("saved.deleteCollection")}: ${current.name}\n\n${t("saved.deleteConfirm")}`)) return;
    try { await api(`/me/collections/${current.id}`, { method: "DELETE" }); setCol(null); cols.reload(); }
    catch (e) { toast(errorText(e, t)); }
  };

  const itemActions: SheetAction[] = menuFor ? [
    { label: t("share.open"), icon: "eye", onSelect: () => nav(`/post/${menuFor.id}`) },
    { label: t("saved.moveTo"), icon: "layers", onSelect: () => setMoveFor(menuFor) },
    { label: t("saved.remove"), icon: "bookmark", destructive: true, onSelect: () => { void unsave(menuFor); } },
  ] : [];
  const moveActions: SheetAction[] = moveFor ? [
    { label: t("saved.noCollection"), icon: "inbox", onSelect: () => { void moveTo(moveFor, null); } },
    ...collections.map((c) => ({ label: c.name, icon: "bookmark", onSelect: () => { void moveTo(moveFor, c); } })),
    { label: t("saved.newCollection"), icon: "plus", onSelect: () => setCreating({ forPost: moveFor }) },
  ] : [];

  return (
    <main className="page">
      <div className="page-head">
        <h1 className="h2">{t("saved.title")}</h1>
        {tab === "posts" && current && <button className="btn btn-ghost btn-sm" onClick={removeCollection}><Icon name="trash" size={16} />{t("saved.deleteCollection")}</button>}
      </div>
      <div className="seg" role="tablist" aria-label={t("saved.title")} style={{ marginBottom: 12 }}>
        <button role="tab" aria-selected={tab === "posts"} className={`chip${tab === "posts" ? " active" : ""}`} onClick={() => setParams({})} data-testid="saved-tab-posts">{t("tools.savedPosts")}</button>
        <button role="tab" aria-selected={tab === "messages"} className={`chip${tab === "messages" ? " active" : ""}`} onClick={() => setParams({ tab: "messages" })} data-testid="saved-tab-messages">{t("tools.savedMessages")}</button>
      </div>
      {tab === "messages" ? <SavedMessages /> : <>
      <div className="chip-row" role="tablist" aria-label={t("saved.title")}>
        <button role="tab" aria-selected={col === null} className={`chip${col === null ? " active" : ""}`} onClick={() => setCol(null)}>{t("saved.all")}</button>
        {collections.map((c) => <button key={c.id} role="tab" aria-selected={col === c.id} className={`chip${col === c.id ? " active" : ""}`} onClick={() => setCol(c.id)}>{c.name} · {c.count}</button>)}
        <button className="chip" onClick={() => setCreating({})}><Icon name="plus" size={14} /> {t("saved.newCollection")}</button>
      </div>
      {list.state === "loading" ? <Loading /> : list.state === "error" && !list.items.length ? <ErrorState error={list.error} onRetry={() => load(null)} />
        : !list.items.length ? <Empty icon="bookmark" title={col ? t("saved.emptyCollection") : t("saved.empty")} sub={col ? undefined : t("saved.emptySub")} />
        : <div className="post-grid">{list.items.map((p, i) => <GridCell key={p.id} post={p} index={i} onMenu={() => setMenuFor(p)} />)}</div>}
      <div ref={sentinel} style={{ height: 1 }} />
      {list.state === "more" && <div className="state"><Spinner /></div>}
      {list.state === "error" && list.items.length > 0 && <ErrorState error={list.error} onRetry={() => load(list.cursor)} />}
      </>}
      {menuFor && <ActionSheet title={t("postMenu.options")} actions={itemActions} onClose={() => setMenuFor(null)} />}
      {moveFor && <ActionSheet title={t("saved.moveTo")} actions={moveActions} onClose={() => setMoveFor(null)} />}
      {creating && (
        <Modal title={t("saved.newCollection")} onClose={() => { setCreating(null); setName(""); }}>
          <form onSubmit={(e) => { e.preventDefault(); void create(); }} className="stack">
            <Field label={t("saved.name")}><input className="input" value={name} maxLength={60} autoFocus onChange={(e) => setName(e.target.value)} dir="auto" /></Field>
            <div className="row">
              <button type="button" className="btn btn-ghost grow" onClick={() => { setCreating(null); setName(""); }}>{t("common.cancel")}</button>
              <button type="submit" className="btn btn-primary grow" disabled={!name.trim() || busy}>{busy ? <Spinner /> : t("common.create")}</button>
            </div>
          </form>
        </Modal>
      )}
    </main>
  );
}
