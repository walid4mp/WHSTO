import { useState } from "react";
import { useParams } from "react-router-dom";
import { useI18n } from "../lib/i18n";
import { useAuth } from "../lib/auth";
import { api } from "../lib/api";
import { errorText } from "../lib/errors";
import { timeAgo } from "../lib/format";
import { PostCard, RichText, type Post } from "../components/Post";
import { Async, Empty, UserLine, useAsync, useToast } from "../components/ui";

type C = { id: string; body: string; parentId: string | null; author: any; likeCount: number; replyCount: number; createdAt: string; liked: boolean };
export default function PostPage() {
  const { id } = useParams();
  const { t } = useI18n();
  const { user } = useAuth();
  const toast = useToast();
  const post = useAsync(() => api<{ post: Post }>(`/posts/${id}`), [id]);
  const comments = useAsync(() => api<{ items: C[] }>(`/posts/${id}/comments`), [id]);
  const [body, setBody] = useState("");
  const [replyTo, setReplyTo] = useState<C | null>(null);
  const [busy, setBusy] = useState(false);
  const send = async () => {
    setBusy(true);
    try {
      const r = await api<{ comment: C }>(`/posts/${id}/comments`, { body: { body, parentId: replyTo?.parentId ?? replyTo?.id } });
      comments.setData((d) => ({ items: [...(d?.items ?? []), r.comment] }));
      setBody(""); setReplyTo(null);
    } catch (e) { toast(errorText(e, t)); } finally { setBusy(false); }
  };
  const like = async (c: C) => {
    try { await api(`/comments/${c.id}/react`, c.liked ? { method: "DELETE" } : { body: { type: "like" } }); comments.setData((d) => ({ items: d!.items.map((x) => (x.id === c.id ? { ...x, liked: !c.liked, likeCount: x.likeCount + (c.liked ? -1 : 1) } : x)) })); } catch (e) { toast(errorText(e, t)); }
  };
  const del = async (c: C) => { try { await api(`/comments/${c.id}`, { method: "DELETE" }); comments.setData((d) => ({ items: d!.items.filter((x) => x.id !== c.id) })); } catch (e) { toast(errorText(e, t)); } };
  return (
    <main className="page">
      <Async s={post}>{(d) => <PostCard post={d.post} />}</Async>
      <h2 className="h3" style={{ margin: "24px 0 12px" }}>{t("feed.comments")}</h2>
      {user && post.data?.post.allowComments !== false && <div className="card" style={{ marginBottom: 16 }}>
        {replyTo && <div className="row between small muted" style={{ marginBottom: 8 }}>@{replyTo.author.username}<button className="btn btn-sm" onClick={() => setReplyTo(null)}>{t("common.cancel")}</button></div>}
        <div className="row"><input className="input" placeholder={t("feed.writeComment")} value={body} maxLength={2000} onChange={(e) => setBody(e.target.value)} onKeyDown={(e) => e.key === "Enter" && body.trim() && send()} dir="auto" /><button className="btn btn-primary" disabled={!body.trim() || busy} onClick={send}>{t("common.send")}</button></div>
      </div>}
      <Async s={comments}>{(d) => d.items.length === 0 ? <Empty icon="comment" title={t("feed.noComments")} /> : (
        <div className="stack">{d.items.map((c) => (
          <div key={c.id} className="card" style={{ marginInlineStart: c.parentId ? 40 : 0 }}>
            <UserLine u={c.author} size={32} sub={timeAgo(c.createdAt, t)} />
            <div className="post-body" dir="auto" style={{ margin: "8px 0" }}><RichText text={c.body} /></div>
            <div className="row">
              <button className={`btn btn-sm ${c.liked ? "btn-primary" : ""}`} onClick={() => like(c)}>♥ {c.likeCount}</button>
              {user && <button className="btn btn-sm" onClick={() => setReplyTo(c)}>{t("feed.reply")}</button>}
              {user?.id === c.author.id && <button className="btn btn-sm btn-danger" onClick={() => del(c)}>{t("common.delete")}</button>}
            </div>
          </div>))}</div>)}
      </Async>
    </main>
  );
}
