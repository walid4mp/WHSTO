import { REPORT_REASONS } from "../components/Safety";
import { useCallback, useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useI18n } from "../lib/i18n";
import { useAuth } from "../lib/auth";
import { api } from "../lib/api";
import { errorText } from "../lib/errors";
import { timeAgo } from "../lib/format";
import { PostCard, RichText, type Mention, type Post } from "../components/Post";
import { Async, Empty, UserLine, useAsync, useToast } from "../components/ui";
import GiftPicker from "../components/Gifts";
import { MentionInput } from "../components/MentionInput";
import { Icon } from "../components/Icon";

type C = { id: string; body: string; parentId: string | null; author: any; likeCount: number; replyCount: number; createdAt: string; editedAt?: string | null; liked: boolean; myReaction?: string | null; reactions?: { type: string; count: number }[]; mentions?: Mention[]; restricted?: boolean };
type Page = { items: C[]; next: string | null; loading: boolean };

const REACTIONS: Record<string, string> = { like: "👍", love: "❤️", haha: "😂", wow: "😮", sad: "😢", angry: "😡", fire: "🔥", clap: "👏" };

/**
 * المنشور والتعليقات (والريلز تفتح هذه الصفحة أيضاً) — نفس نظام التطبيق: ترتيب، تحميل تدريجي، تعليق مثبت،
 * ردود متداخلة، تفاعلات بالرموز، إشارات @ مع اقتراحات، تعديل وحذف وإبلاغ.
 */
export default function PostPage() {
  const { id } = useParams();
  const { t } = useI18n();
  const { user } = useAuth();
  const toast = useToast();
  const nav = useNavigate();
  const leave = () => (window.history.length > 1 ? nav(-1) : nav("/home", { replace: true }));
  const post = useAsync(() => api<{ post: Post }>(`/posts/${id}`), [id]);
  const [sort, setSort] = useState<"top" | "new">("top");
  const [page, setPage] = useState<Page & { pinned: C | null; error?: unknown }>({ items: [], next: null, loading: true, pinned: null });
  const [replies, setReplies] = useState<Record<string, Page>>({});
  const [body, setBody] = useState("");
  const [replyTo, setReplyTo] = useState<C | null>(null);
  const [editing, setEditing] = useState<{ id: string; body: string } | null>(null);
  const [reporting, setReporting] = useState<string | null>(null);
  const [picker, setPicker] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const postAuthorId: string | undefined = post.data?.post.author?.id;
  const [edited, setEdited] = useState<{ id?: string; allowComments: boolean } | null>(null);
  const commentsOff = (edited && edited.id === id ? edited.allowComments : post.data?.post.allowComments) === false;
  const canComment = !!user && (!commentsOff || postAuthorId === user.id);
  const isOwner = !!user && postAuthorId === user.id;

  const load = useCallback(async (cursor: string | null) => {
    setPage((p) => ({ ...p, loading: true, error: undefined }));
    try {
      const r = await api<{ items: C[]; nextCursor: string | null; pinned?: C | null }>(`/posts/${id}/comments`, { query: { sort, cursor: cursor ?? undefined } });
      setPage((p) => ({ items: cursor ? [...p.items, ...r.items.filter((x) => !p.items.some((y) => y.id === x.id))] : r.items, next: r.nextCursor, loading: false, pinned: cursor ? p.pinned : r.pinned ?? null }));
    } catch (e) { setPage((p) => ({ ...p, loading: false, error: e })); }
  }, [id, sort]);
  useEffect(() => { setReplies({}); void load(null); }, [load]);

  const patch = (cid: string, fn: (c: C) => C | null) => {
    setPage((p) => ({ ...p, pinned: p.pinned && p.pinned.id === cid ? fn(p.pinned) : p.pinned, items: p.items.map((x) => (x.id === cid ? fn(x) : x)).filter(Boolean) as C[] }));
    setReplies((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, { ...v, items: v.items.map((x) => (x.id === cid ? fn(x) : x)).filter(Boolean) as C[] }])));
  };
  const loadReplies = async (c: C, more = false) => {
    const cur = replies[c.id];
    if (cur && !more) { setReplies((r) => { const n = { ...r }; delete n[c.id]; return n; }); return; }
    setReplies((r) => ({ ...r, [c.id]: { items: cur?.items ?? [], next: cur?.next ?? null, loading: true } }));
    try {
      const r = await api<{ items: C[]; nextCursor: string | null }>(`/posts/${id}/comments`, { query: { parentId: c.id, limit: 20, cursor: more ? cur?.next ?? undefined : undefined } });
      setReplies((x) => { const old = more ? x[c.id]?.items ?? [] : []; return { ...x, [c.id]: { items: [...old, ...r.items.filter((i) => !old.some((o) => o.id === i.id))], next: r.nextCursor, loading: false } }; });
    } catch (e) { setReplies((x) => { const n = { ...x }; delete n[c.id]; return n; }); toast(errorText(e, t)); }
  };
  // صندوق الهدايا داخل التعليقات: لصاحب المنشور إذا كان مبدعاً
  const [gifting, setGifting] = useState(false);
  const pp = post.data?.post, giftTo = user && pp?.giftable && pp.author?.id && pp.author.id !== user.id ? pp.author : null;
  const send = async () => {
    if (!body.trim() || busy) return;
    setBusy(true);
    try {
      const parentId = replyTo ? replyTo.parentId ?? replyTo.id : undefined;
      const r = await api<{ comment: C }>(`/posts/${id}/comments`, { body: { body: body.trim(), parentId } });
      if (parentId) {
        setReplies((x) => ({ ...x, [parentId]: { items: [...(x[parentId]?.items ?? []).filter((i) => i.id !== r.comment.id), r.comment], next: x[parentId]?.next ?? null, loading: false } }));
        patch(parentId, (c) => ({ ...c, replyCount: (c.replyCount ?? 0) + 1 }));
      } else setPage((p) => ({ ...p, items: [r.comment, ...p.items.filter((i) => i.id !== r.comment.id)] }));
      setBody(""); setReplyTo(null);
    } catch (e) { toast(errorText(e, t)); } finally { setBusy(false); }
  };
  const saveEdit = async () => {
    if (!editing?.body.trim()) return;
    try {
      const r = await api<{ comment: C }>(`/comments/${editing.id}`, { method: "PATCH", body: { body: editing.body.trim() } });
      patch(editing.id, (c) => ({ ...c, ...r.comment }));
      setEditing(null); toast(t("postMenu.updated"));
    } catch (e) { toast(errorText(e, t)); }
  };
  const react = async (c: C, type = "like") => {
    setPicker(null);
    const prev = c.myReaction ?? (c.liked ? "like" : null);
    const next = prev === type ? null : type;
    const bump = (list: C["reactions"] = []) => {
      const m = new Map(list.map((r) => [r.type, r.count]));
      if (prev) m.set(prev, Math.max(0, (m.get(prev) ?? 1) - 1));
      if (next) m.set(next, (m.get(next) ?? 0) + 1);
      return [...m].filter(([, n]) => n > 0).map(([type, count]) => ({ type, count })).sort((a, b) => b.count - a.count).slice(0, 3);
    };
    patch(c.id, (x) => ({ ...x, liked: !!next, myReaction: next, likeCount: x.likeCount + (next ? 1 : 0) - (prev ? 1 : 0), reactions: bump(x.reactions) }));
    try { await api(`/comments/${c.id}/react`, next ? { body: { type: next } } : { method: "DELETE" }); }
    catch (e) { patch(c.id, (x) => ({ ...x, liked: c.liked, myReaction: c.myReaction, likeCount: c.likeCount, reactions: c.reactions })); toast(errorText(e, t)); }
  };
  const del = async (c: C) => {
    if (!window.confirm(`${t("feed.deleteComment")}\n\n${t("feed.deleteCommentConfirm")}`)) return;
    try {
      await api(`/comments/${c.id}`, { method: "DELETE" });
      patch(c.id, () => null);
      if (c.parentId) patch(c.parentId, (p) => ({ ...p, replyCount: Math.max(0, (p.replyCount ?? 1) - 1) }));
      toast(t("feed.deleted"));
    } catch (e) { toast(errorText(e, t)); }
  };
  const pin = async (c: C) => {
    const unpin = page.pinned?.id === c.id;
    try { await api(`/posts/${id}/pinned-comment`, { method: "PUT", body: { commentId: unpin ? null : c.id } }); toast(t(unpin ? "cm.unpinnedToast" : "cm.pinnedToast")); void load(null); }
    catch (e) { toast(errorText(e, t)); }
  };
  const approve = async (c: C) => {
    try { await api(`/comments/${c.id}/approve`, { method: "POST" }); patch(c.id, (x) => ({ ...x, restricted: false })); toast(t("safety.approved")); } catch (e) { toast(errorText(e, t)); }
  };
  const report = async (c: C, reason: string) => {
    setReporting(null);
    try { await api("/reports", { body: { targetType: "comment", targetId: c.id, reason } }); toast(t("report.sent")); } catch (e) { toast(errorText(e, t)); }
  };
  const startReply = (c: C) => { setReplyTo(c); setBody(c.parentId && c.author.id !== user?.id ? `@${c.author.username} ` : ""); };

  const renderComment = (c: C, pinned = false) => {
    const mine = user?.id === c.author.id;
    const rs = replies[c.id];
    const my = c.myReaction ?? (c.liked ? "like" : null);
    const total = (c.reactions ?? []).reduce((n, r) => n + r.count, 0) || c.likeCount;
    return (
      <div key={(pinned ? "pin-" : "") + c.id} className="stack-1" data-testid={pinned ? "pinned-comment" : c.parentId ? "reply" : "comment"}>
        <div className={`card${pinned ? " cm-pinned" : ""}`} style={{ marginInlineStart: c.parentId ? 40 : 0 }}>
          {pinned && <div className="cm-pin-tag"><Icon name="pin" size={12} />{t("cm.pinned")}</div>}
          {c.restricted && <div className="cm-pin-tag" data-testid="comment-restricted" style={{ color: "var(--gold, #d4af37)" }}><Icon name="shield" size={12} />{t("safety.restrictedBadge")}</div>}
          <UserLine u={c.author} size={c.parentId ? 28 : 32} sub={`${timeAgo(c.createdAt, t)}${c.editedAt ? ` · ${t("postMenu.edited")}` : ""}`} />
          {editing?.id === c.id ? (
            <div className="row" style={{ margin: "8px 0", alignItems: "flex-end" }}>
              <MentionInput autoFocus value={editing.body} onChange={(v) => setEditing({ id: c.id, body: v })} onSubmit={saveEdit} ariaLabel={t("postMenu.editComment")} />
              <button className="btn btn-primary btn-sm" disabled={!editing.body.trim()} onClick={saveEdit}>{t("common.save")}</button>
              <button className="btn btn-ghost btn-sm" onClick={() => setEditing(null)}>{t("common.cancel")}</button>
            </div>
          ) : <div className="post-body" dir="auto" style={{ margin: "8px 0" }}><RichText text={c.body} mentions={c.mentions} /></div>}
          <div className="row wrap">
            <span className="cm-react-wrap" onMouseLeave={() => setPicker((p) => (p === c.id ? null : p))}>
              <button className={`btn btn-sm ${my ? "btn-primary" : ""}`} data-testid="comment-like" onClick={() => react(c, my && my !== "like" ? my : "like")} onContextMenu={(e) => { e.preventDefault(); setPicker(c.id); }} onMouseEnter={() => setPicker(c.id)} aria-pressed={!!my}>
                {my && my !== "like" ? `${REACTIONS[my]} ${t(`cm.reactions.${my}`)}` : `♥ ${t("feed.like")}`}
              </button>
              {picker === c.id && (
                <span className="cm-react-pop card" role="group" aria-label={t("cm.react")} data-testid="reaction-picker">
                  {Object.entries(REACTIONS).map(([k, e]) => <button key={k} className={my === k ? "on" : ""} data-testid={`react-${k}`} title={t(`cm.reactions.${k}`)} aria-label={t(`cm.reactions.${k}`)} onClick={() => react(c, k)}>{e}</button>)}
                </span>
              )}
            </span>
            {total > 0 && <span className="cm-reactions muted" data-testid="comment-reactions">{(c.reactions?.length ? c.reactions : [{ type: "like", count: total }]).map((r) => REACTIONS[r.type] ?? "👍").join("")} {total}</span>}
            {canComment && <button className="btn btn-sm" data-testid="comment-reply" onClick={() => startReply(c)}>{t("feed.reply")}</button>}
            {isOwner && c.restricted && <button className="btn btn-sm btn-ghost" data-testid="comment-approve" onClick={() => approve(c)}>{t("safety.approve")}</button>}
            {isOwner && !c.parentId && <button className="btn btn-sm btn-ghost" data-testid="comment-pin" onClick={() => pin(c)}>{page.pinned?.id === c.id ? t("cm.unpin") : t("cm.pin")}</button>}
            {mine && editing?.id !== c.id && <button className="btn btn-sm" onClick={() => setEditing({ id: c.id, body: c.body })}>{t("common.edit")}</button>}
            {(mine || isOwner) && <button className="btn btn-sm btn-danger" onClick={() => del(c)}>{t("common.delete")}</button>}
            {user && !mine && <button className="btn btn-sm btn-ghost" onClick={() => setReporting(reporting === c.id ? null : c.id)} aria-expanded={reporting === c.id}>{t("common.report")}</button>}
          </div>
          {reporting === c.id && (
            <div className="row wrap" style={{ marginTop: 8 }} role="group" aria-label={t("report.title")}>
              {REPORT_REASONS.map((r) => <button key={r} className="chip" onClick={() => report(c, r)}>{t(`report.reasons.${r}`)}</button>)}
            </div>
          )}
          {!c.parentId && c.replyCount > 0 && (
            <button className="btn btn-sm btn-ghost" style={{ marginTop: 8 }} data-testid="view-replies" onClick={() => loadReplies(c)}>
              {rs && !rs.loading ? t("feed.hideReplies") : rs?.loading && !rs.items.length ? t("common.loading") : t("feed.viewReplies", { n: c.replyCount })}
            </button>
          )}
        </div>
        {rs?.items.map((r) => renderComment(r))}
        {rs?.next && <button className="btn btn-sm btn-ghost" style={{ marginInlineStart: 40 }} onClick={() => loadReplies(c, true)}>{rs.loading ? t("common.loading") : t("cm.moreReplies")}</button>}
      </div>
    );
  };

  return (
    <main className="page">
      <Async s={post}>{(d) => <PostCard post={d.post} showPinned onRemoved={leave} onAuthorHidden={leave} onEdited={(np) => setEdited({ id, allowComments: np.allowComments !== false })} />}</Async>
      <div className="row between wrap" style={{ margin: "24px 0 12px" }}>
        <h2 className="h3" style={{ margin: 0 }}>{t("feed.comments")}</h2>
        <div className="row" role="tablist" data-testid="comment-sort">
          {(["top", "new"] as const).map((k) => <button key={k} role="tab" aria-selected={sort === k} data-testid={`sort-${k}`} className={`chip${sort === k ? " active" : ""}`} onClick={() => setSort(k)}>{t(k === "top" ? "cm.sortTop" : "cm.sortNew")}</button>)}
        </div>
      </div>
      {commentsOff && <div className="alert" role="status" style={{ marginBottom: 16 }}>{t("postMenu.commentsOff")}</div>}
      {canComment && <div className="card" style={{ marginBottom: 16 }}>
        {replyTo && <div className="row between small muted" style={{ marginBottom: 8 }}>{t("feed.replyingTo", { name: replyTo.author.displayName })}<button className="btn btn-sm" onClick={() => { setReplyTo(null); setBody(""); }}>{t("common.cancel")}</button></div>}
        <div className="row" style={{ alignItems: "flex-end" }}>
          <MentionInput testId="comment-input" value={body} onChange={setBody} onSubmit={send} placeholder={t("feed.writeComment")} autoFocus={!!replyTo} />
          {giftTo && <button type="button" className="icon-btn" data-testid="comment-gift" aria-label={t("gifts.send")} title={t("gifts.send")} onClick={() => setGifting(true)}><Icon name="gift" /></button>}
          <button className="btn btn-primary" data-testid="comment-send" disabled={!body.trim() || busy} onClick={send}>{t("common.send")}</button>
        </div>
      </div>}
      {gifting && giftTo && <GiftPicker receiverId={giftTo.id} receiverName={giftTo.displayName} postId={id} onClose={() => setGifting(false)} />}
      {page.pinned && <div style={{ marginBottom: 12 }}>{renderComment(page.pinned, true)}</div>}
      {page.loading && !page.items.length ? <div className="muted">{t("common.loading")}</div>
        : page.error ? <div className="alert">{errorText(page.error, t)} <button className="btn btn-sm" onClick={() => load(null)}>{t("common.retry")}</button></div>
        : page.items.length === 0 && !page.pinned ? <Empty icon="comment" title={t("feed.noComments")} />
        : <div className="stack">{page.items.map((c) => renderComment(c))}</div>}
      {page.next && <button className="btn btn-ghost" style={{ marginTop: 12, width: "100%" }} data-testid="comments-more" disabled={page.loading} onClick={() => load(page.next)}>{page.loading ? t("common.loading") : t("cm.loadMore")}</button>}
    </main>
  );
}
