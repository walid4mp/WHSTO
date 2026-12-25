import { useEffect, useMemo, useState } from "react";
import { api } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { errorText } from "../lib/errors";
import { convName, type Conv } from "../lib/chat";
import { Avatar, Sheet, Spinner, Verified, useAsync, useToast } from "./ui";
import { Icon } from "./Icon";
import { siteUrl } from "../lib/base";

type Target = { key: string; kind: "conv" | "user"; id: string; name: string; avatar: string | null; sub: string; verifiedType?: string | null };
type SendResult = { userId?: string; conversationId?: string; ok: boolean; error?: string };
type UserLite = { id: string; username: string; displayName: string; avatarUrl: string | null; verifiedType?: string | null };
const MAX = 20;

/** رابط المنشور على الموقع (نفس الرابط الذي يرسله التطبيق) */
export const postUrl = (id: string) => siteUrl(`/post/${id}`);

/** يؤخر القيمة حتى يتوقف المستخدم عن الكتابة (لا طلب بحث مع كل حرف) */
function useDebounced<T>(v: T, ms: number) {
  const [d, setD] = useState(v);
  useEffect(() => { const h = setTimeout(() => setD(v), ms); return () => clearTimeout(h); }, [v, ms]);
  return d;
}

/** نسخ نص إلى الحافظة، مع بديل للمتصفحات التي تمنع واجهة الحافظة */
export async function copyText(text: string) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* نجرب الطريقة القديمة */ }
  const ta = document.createElement("textarea");
  ta.value = text; ta.setAttribute("readonly", ""); ta.style.position = "fixed"; ta.style.opacity = "0";
  document.body.appendChild(ta); ta.select();
  const ok = document.execCommand("copy");
  ta.remove();
  return ok;
}

/**
 * مشاركة منشور داخل WHSTO — نفس سلوك التطبيق: اختيار عدة محادثات أو أشخاص، بحث، تعليق اختياري، ثم إرسال واحد.
 * الخادم يتحقق لكل مستلم من حق رؤية المنشور والحظر وإعدادات المراسلة، ومفتاح العملية يمنع التكرار عند إعادة المحاولة.
 */
export function ShareSheet({ postId, storyId, onClose, onShared }: { postId?: string; storyId?: string; onClose: () => void; onShared?: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [q, setQ] = useState("");
  const dq = useDebounced(q.trim(), 300);
  const convs = useAsync(() => api<{ items: Conv[] }>("/conversations", { query: { filter: "inbox" } }), []);
  const people = useAsync(() => (dq.length >= 2 ? api<{ items: UserLite[] }>("/search/users", { query: { q: dq } }) : Promise.resolve({ items: [] as UserLite[] })), [dq]);
  const [sel, setSel] = useState<Target[]>([]);
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  // مفتاح واحد لكل نافذة مشاركة: إعادة الإرسال بعد خطأ شبكة لا تكرر الرسالة عند من وصلته
  const [clientKey] = useState(() => crypto.randomUUID().replace(/-/g, "").slice(0, 24));
  // القصص لا رابط عاماً لها: المشاركة داخل المحادثات فقط
  const link = postId ? postUrl(postId) : null;
  const sendPath = storyId ? `/stories/${storyId}/send` : `/posts/${postId}/send`;

  const convTargets = useMemo<Target[]>(() => (convs.data?.items ?? []).map((c) => {
    // محادثة «love» ثنائية مثل المباشرة (الطرف الآخر)، والمجموعة وحدها تُعرض كمجموعة
    const group = c.type === "group";
    const other = c.members[0];
    return { key: `c:${c.id}`, kind: "conv", id: c.id, name: convName(c), avatar: c.avatarUrl ?? (group ? null : other?.avatarUrl ?? null),
      sub: group ? `${t("share.group")} · ${c.members.length + 1}` : other ? `@${other.username}` : "", verifiedType: group ? null : other?.verifiedType };
  }), [convs.data, t]);
  // شخص لديه محادثة مباشرة معك يُختار عبر محادثته (لا يظهر مرتين)
  const directByUser = useMemo(() => new Set((convs.data?.items ?? []).filter((c) => c.type === "direct" && c.members[0]).map((c) => c.members[0].id)), [convs.data]);
  const needle = q.trim().toLowerCase();
  const shownConvs = needle ? convTargets.filter((c) => c.name.toLowerCase().includes(needle) || c.sub.toLowerCase().includes(needle)) : convTargets;
  const shownPeople: Target[] = (dq.length >= 2 ? people.data?.items ?? [] : []).filter((u) => !directByUser.has(u.id))
    .map((u) => ({ key: `u:${u.id}`, kind: "user", id: u.id, name: u.displayName, avatar: u.avatarUrl, sub: `@${u.username}`, verifiedType: u.verifiedType }));

  const isSel = (k: string) => sel.some((x) => x.key === k);
  const toggle = (x: Target) => {
    if (isSel(x.key)) { setSel((s) => s.filter((y) => y.key !== x.key)); return; }
    if (sel.length >= MAX) { toast(t("share.max")); return; }
    setSel((s) => [...s, x]);
  };

  const send = async () => {
    if (!sel.length || busy) return;
    setBusy(true);
    try {
      const r = await api<{ sent: number; results: SendResult[] }>(sendPath, {
        body: { userIds: sel.filter((x) => x.kind === "user").map((x) => x.id), conversationIds: sel.filter((x) => x.kind === "conv").map((x) => x.id), body: comment.trim() || undefined, clientKey },
      });
      const failed = sel.filter((x) => r.results.some((res) => !res.ok && (x.kind === "user" ? res.userId === x.id : res.conversationId === x.id)));
      if (!failed.length) { toast(t("share.sent", { n: r.sent })); onShared?.(); onClose(); return; }
      const names = failed.map((x) => x.name).join("، ");
      toast(r.sent ? t("share.partial", { ok: r.sent, n: sel.length, names }) : t("share.failed", { names }));
      if (r.sent) onShared?.();
      // تبقى المحادثات التي فشل الإرسال إليها محددة لتعيد المحاولة أو تلغيها
      setSel(failed);
    } catch (e) { toast(errorText(e, t)); } finally { setBusy(false); }
  };
  const copy = async () => { if (link) toast(t((await copyText(link)) ? "postMenu.linkCopied" : "common.error")); };
  const canShareOut = typeof navigator !== "undefined" && typeof navigator.share === "function";
  const other = async () => {
    if (!link) return;
    try { await navigator.share({ url: link }); api(`/posts/${postId}/share`, { method: "POST" }).catch(() => {}); onShared?.(); } catch { /* أُلغيت */ }
  };

  const row = (x: Target) => {
    const on = isSel(x.key);
    return (
      <button key={x.key} type="button" role="checkbox" aria-checked={on} className={`share-row${on ? " on" : ""}`} onClick={() => toggle(x)}>
        <Avatar src={x.avatar} name={x.name} size={44} />
        <span className="grow" style={{ minWidth: 0 }}>
          <span className="row bold ellipsis" style={{ gap: 4 }}><span className="ellipsis">{x.name}</span><Verified type={x.verifiedType} /></span>
          {x.sub && <span className="faint xs ellipsis" style={{ display: "block" }}><bdi>{x.sub}</bdi></span>}
        </span>
        <span className="share-check" aria-hidden="true">{on && <Icon name="check" size={16} />}</span>
      </button>
    );
  };

  const footer = (
    <>
      {sel.length > 0 && <input className="input" placeholder={t("share.comment")} aria-label={t("share.comment")} value={comment} maxLength={1000} onChange={(e) => setComment(e.target.value)} dir="auto" onKeyDown={(e) => { if (e.key === "Enter") void send(); }} />}
      <button className="btn btn-primary btn-block" disabled={!sel.length || busy} onClick={send}>{busy ? <Spinner /> : <Icon name="send" size={18} />}{t("share.send", { n: sel.length })}</button>
      {link && <div className="row" style={{ gap: 8 }}>
        <button className="btn grow" onClick={copy}><Icon name="link" size={18} />{t("postMenu.copyLink")}</button>
        {canShareOut && <button className="btn grow" onClick={other}><Icon name="share" size={18} /><span className="ellipsis">{t("share.other")}</span></button>}
      </div>}
    </>
  );

  return (
    <Sheet title={storyId ? t("stories.share") : t("share.title")} onClose={onClose} footer={footer} className="share-sheet">
      <div className="share-search">
        <span className="share-search-ic"><Icon name="search" size={18} /></span>
        <input className="input" type="search" placeholder={t("share.search")} aria-label={t("share.search")} value={q} onChange={(e) => setQ(e.target.value)} autoComplete="off" />
      </div>
      {sel.length > 0 && (
        <div className="share-chips" aria-label={t("share.sendTo")}>
          {sel.map((x) => (
            <button key={x.key} type="button" className="share-chip" onClick={() => toggle(x)} aria-label={`${t("common.delete")} ${x.name}`}>
              <Avatar src={x.avatar} name={x.name} size={24} /><span className="ellipsis">{x.name}</span><Icon name="x" size={14} />
            </button>
          ))}
        </div>
      )}
      {convs.loading && !convs.data ? <div className="state"><Spinner /></div> : (
        <div className="share-list">
          {shownConvs.length > 0 && <div className="share-label">{t("share.recent")}</div>}
          {shownConvs.map(row)}
          {shownPeople.length > 0 && <div className="share-label">{t("share.people")}</div>}
          {shownPeople.map(row)}
          {people.loading && dq.length >= 2 && <div className="state" style={{ padding: 12 }}><Spinner /></div>}
          {!shownConvs.length && !shownPeople.length && !(people.loading && dq.length >= 2) && (
            <div className="muted small" style={{ textAlign: "center", padding: "24px 8px" }}>{needle ? t("explore.noResults") : t("share.empty")}</div>
          )}
        </div>
      )}
    </Sheet>
  );
}
