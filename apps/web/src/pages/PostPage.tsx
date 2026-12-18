import { useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useI18n } from "../lib/i18n";
import { useAuth } from "../lib/auth";
import { api } from "../lib/api";
import { errorText } from "../lib/errors";
import { timeAgo } from "../lib/format";
import { PostCard, RichText, type Post } from "../components/Post";
import { Async, Empty, UserLine, useAsync, useToast } from "../components/ui";

type C = { id: string; body: string; parentId: string | null; author: any; likeCount: number; replyCount: number; createdAt: string; editedAt?: string | null; liked: boolean };
const REPORT_REASONS = ["spam", "harassment", "hate", "violence", "nudity", "misinformation", "scam", "other"] as const;

/** المنشور والتعليقات — نفس سلوك تطبيق الجوال: الردود تُجلب عند الطلب، تعديل وحذف بصلاحيات الخادم، إبلاغ */
export default function PostPage() {
  const { id } = useParams();
  const { t } = useI18n();
  const { user } = useAuth();
  const toast = useToast();
  const nav = useNavigate();
  // حذف المنشور أو حظر/كتم صاحبه من صفحته: نعود (أو إلى الرئيسية إن فُتحت الصفحة مباشرة)
  const leave = () => (window.history.length > 1 ? nav(-1) : nav("/home", { replace: true }));
  const post = useAsync(() => api<{ post: Post }>(`/posts/${id}`), [id]);
  const comments = useAsync(() => api<{ items: C[] }>(`/posts/${id}/comments`), [id]);
  const [replies, setReplies] = useState<Record<string, C[] | "loading">>({});
  const [body, setBody] = useState("");
  const [replyTo, setReplyTo] = useState<C | null>(null);
  const [editing, setEditing] = useState<{ id: string; body: string } | null>(null);
  const [reporting, setReporting] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const postAuthorId: string | undefined = post.data?.post.author?.id;
  // صاحب المنشور أوقف التعليقات: الخادم يرفضها من غيره، فلا نعرض لهم مربع التعليق.
  // تعديل المنشور من قائمته يحدّث هذه الحالة فوراً (دون إعادة تحميل البطاقة وما تغيّر فيها)
  const [edited, setEdited] = useState<{ id?: string; allowComments: boolean } | null>(null);
  const commentsOff = (edited && edited.id === id ? edited.allowComments : post.data?.post.allowComments) === false;
  const canComment = !!user && (!commentsOff || postAuthorId === user.id);

  const patch = (cid: string, fn: (c: C) => C | null) => {
    comments.setData((d) => (d ? { items: d.items.map((x) => (x.id === cid ? fn(x) : x)).filter(Boolean) as C[] } : d));
    setReplies((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v === "loading" ? v : (v.map((x) => (x.id === cid ? fn(x) : x)).filter(Boolean) as C[])])));
  };
  const toggleReplies = async (c: C) => {
    if (Array.isArray(replies[c.id])) { setReplies((r) => { const n = { ...r }; delete n[c.id]; return n; }); return; }
    setReplies((r) => ({ ...r, [c.id]: "loading" }));
    try { const r = await api<{ items: C[] }>(`/posts/${id}/comments`, { query: { parentId: c.id, limit: 50 } }); setReplies((x) => ({ ...x, [c.id]: r.items })); }
    catch (e) { setReplies((x) => { const n = { ...x }; delete n[c.id]; return n; }); toast(errorText(e, t)); }
  };
  const send = async () => {
    setBusy(true);
    try {
      const parentId = replyTo ? replyTo.parentId ?? replyTo.id : undefined;
      const r = await api<{ comment: C }>(`/posts/${id}/comments`, { body: { body, parentId } });
      if (parentId) {
        setReplies((x) => ({ ...x, [parentId]: [...(Array.isArray(x[parentId]) ? (x[parentId] as C[]) : []), r.comment] }));
        patch(parentId, (c) => ({ ...c, replyCount: (c.replyCount ?? 0) + 1 }));
      } else comments.setData((d) => ({ items: [r.comment, ...(d?.items ?? [])] }));
      setBody(""); setReplyTo(null);
    } catch (e) { toast(errorText(e, t)); } finally { setBusy(false); }
  };
  const saveEdit = async () => {
    if (!editing?.body.trim()) return;
    try {
      const r = await api<{ comment: C }>(`/comments/${editing.id}`, { method: "PATCH", body: { body: editing.body.trim() } });
      patch(editing.id, (c) => ({ ...c, body: r.comment.body, editedAt: r.comment.editedAt ?? new Date().toISOString() }));
      setEditing(null); toast(t("postMenu.updated"));
    } catch (e) { toast(errorText(e, t)); }
  };
  const like = async (c: C) => {
    try { await api(`/comments/${c.id}/react`, c.liked ? { method: "DELETE" } : { body: { type: "like" } }); patch(c.id, (x) => ({ ...x, liked: !c.liked, likeCount: x.likeCount + (c.liked ? -1 : 1) })); } catch (e) { toast(errorText(e, t)); }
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
  const report = async (c: C, reason: string) => {
    setReporting(null);
    try { await api("/reports", { body: { targetType: "comment", targetId: c.id, reason } }); toast(t("report.sent")); } catch (e) { toast(errorText(e, t)); }
  };

  const renderComment = (c: C) => {
    const mine = user?.id === c.author.id;
    const rs = replies[c.id];
    return (
      <div key={c.id} className="stack-1">
        <div className="card" style={{ marginInlineStart: c.parentId ? 40 : 0 }}>
          <UserLine u={c.author} size={c.parentId ? 28 : 32} sub={`${timeAgo(c.createdAt, t)}${c.editedAt ? ` · ${t("postMenu.edited")}` : ""}`} />
          {editing?.id === c.id ? (
            <div className="row" style={{ margin: "8px 0" }}>
              <input className="input" autoFocus value={editing.body} maxLength={2000} dir="auto" aria-label={t("postMenu.editComment")} onChange={(e) => setEditing({ id: c.id, body: e.target.value })} onKeyDown={(e) => { if (e.key === "Enter") saveEdit(); if (e.key === "Escape") setEditing(null); }} />
              <button className="btn btn-primary btn-sm" disabled={!editing.body.trim()} onClick={saveEdit}>{t("common.save")}</button>
              <button className="btn btn-ghost btn-sm" onClick={() => setEditing(null)}>{t("common.cancel")}</button>
            </div>
          ) : <div className="post-body" dir="auto" style={{ margin: "8px 0" }}><RichText text={c.body} /></div>}
          <div className="row wrap">
            <button className={`btn btn-sm ${c.liked ? "btn-primary" : ""}`} onClick={() => like(c)} aria-pressed={c.liked}>♥ {c.likeCount}</button>
            {canComment && <button className="btn btn-sm" onClick={() => setReplyTo(c)}>{t("feed.reply")}</button>}
            {mine && editing?.id !== c.id && <button className="btn btn-sm" onClick={() => setEditing({ id: c.id, body: c.body })}>{t("common.edit")}</button>}
            {(mine || postAuthorId === user?.id) && <button className="btn btn-sm btn-danger" onClick={() => del(c)}>{t("common.delete")}</button>}
            {user && !mine && <button className="btn btn-sm btn-ghost" onClick={() => setReporting(reporting === c.id ? null : c.id)} aria-expanded={reporting === c.id}>{t("common.report")}</button>}
          </div>
          {reporting === c.id && (
            <div className="row wrap" style={{ marginTop: 8 }} role="group" aria-label={t("report.title")}>
              {REPORT_REASONS.map((r) => <button key={r} className="chip" onClick={() => report(c, r)}>{t(`report.reasons.${r}`)}</button>)}
            </div>
          )}
          {!c.parentId && c.replyCount > 0 && (
            <button className="btn btn-sm btn-ghost" style={{ marginTop: 8 }} onClick={() => toggleReplies(c)}>
              {Array.isArray(rs) ? t("feed.hideReplies") : rs === "loading" ? t("common.loading") : t("feed.viewReplies", { n: c.replyCount })}
            </button>
          )}
        </div>
        {Array.isArray(rs) && rs.map(renderComment)}
      </div>
    );
  };

  return (
    <main className="page">
      <Async s={post}>{(d) => <PostCard post={d.post} showPinned onRemoved={leave} onAuthorHidden={leave} onEdited={(np) => setEdited({ id, allowComments: np.allowComments !== false })} />}</Async>
      <h2 className="h3" style={{ margin: "24px 0 12px" }}>{t("feed.comments")}</h2>
      {commentsOff && <div className="alert" role="status" style={{ marginBottom: 16 }}>{t("postMenu.commentsOff")}</div>}
      {canComment && <div className="card" style={{ marginBottom: 16 }}>
        {replyTo && <div className="row between small muted" style={{ marginBottom: 8 }}>{t("feed.replyingTo", { name: replyTo.author.displayName })}<button className="btn btn-sm" onClick={() => setReplyTo(null)}>{t("common.cancel")}</button></div>}
        <div className="row"><input className="input" placeholder={t("feed.writeComment")} value={body} maxLength={2000} onChange={(e) => setBody(e.target.value)} onKeyDown={(e) => e.key === "Enter" && body.trim() && send()} dir="auto" /><button className="btn btn-primary" disabled={!body.trim() || busy} onClick={send}>{t("common.send")}</button></div>
      </div>}
      <Async s={comments}>{(d) => d.items.length === 0 ? <Empty icon="comment" title={t("feed.noComments")} /> : <div className="stack">{d.items.map(renderComment)}</div>}</Async>
    </main>
  );
}
