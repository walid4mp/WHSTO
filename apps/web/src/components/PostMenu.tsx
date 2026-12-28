import { useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Link, useNavigate } from "react-router-dom";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useI18n } from "../lib/i18n";
import { errorText } from "../lib/errors";
import { DownloadPreparing, downloadPost } from "../lib/download";
import { ActionSheet, Modal, Spinner, useToast, type SheetAction } from "./ui";
import { Icon } from "./Icon";
import { ShareSheet, copyText, postUrl } from "./ShareSheet";
import { MuteSheet, REPORT_REASONS as ALL_REASONS, ReportFlow } from "./Safety";

type Post = Record<string, any>;
/** للتوافق مع من يستورد القائمة من هنا */
export const REPORT_REASONS = ALL_REASONS;

/** هل في المنشور صورة أو مقطع جاهز يمكن حفظه؟ */
export const hasSavableMedia = (p: Post) => (p.media ?? []).some((m: { kind: string; status: string }) => m.status === "ready" && (m.kind === "image" || m.kind === "video"));
/** إعادة نشر خالصة (بلا تعليق): تُعرض كإشارة إلى الأصل لا كمنشور مستقل */
export const isPureRepost = (p: Post) => !!p.repostOf && !p.body;

/** مفتاح تشغيل/إيقاف بنص وشرح (يُستعمل في إعدادات المنشور عند النشر والتعديل) */
export function Toggle({ label, hint, checked, onChange, disabled }: { label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <label className="toggle-row">
      <span className="grow"><span style={{ display: "block" }}>{label}</span>{hint && <span className="faint xs" style={{ display: "block" }}>{hint}</span>}</span>
      <input type="checkbox" className="switch" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
    </label>
  );
}

/** تعديل منشور: النص والجمهور، والسماح بالتعليقات وبتنزيل الوسائط — الخادم يقبل التعديل من صاحب المنشور فقط */
export function EditPost({ post, onClose, onSaved }: { post: Post; onClose: () => void; onSaved: (p: Post) => void }) {
  const { t } = useI18n();
  const [body, setBody] = useState<string>(post.body ?? "");
  const [visibility, setVisibility] = useState<string>(post.visibility ?? "public");
  const [allowComments, setAllowComments] = useState<boolean>(post.allowComments !== false);
  const [allowDownload, setAllowDownload] = useState<boolean>(post.allowDownload !== false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const media = hasSavableMedia(post);
  const save = async () => {
    setBusy(true); setErr(null);
    try {
      const r = await api<{ post: Post }>(`/posts/${post.postId ?? post.id}`, { method: "PATCH", body: { body, visibility, allowComments, ...(media ? { allowDownload } : {}) } });
      onSaved(r.post);
    } catch (e) { setErr(errorText(e, t)); } finally { setBusy(false); }
  };
  return (
    <Modal title={t("postMenu.edit")} onClose={onClose}>
      <div className="stack">
        <textarea className="textarea" value={body} maxLength={5000} onChange={(e) => setBody(e.target.value)} dir="auto" autoFocus aria-label={t("postMenu.edit")} style={{ minHeight: 140 }} />
        <div className="stack-1">
          <div className="faint xs bold">{t("postMenu.audience")}</div>
          <div className="row wrap">{(["public", "followers", "friends", "private"] as const).map((v) => <button key={v} type="button" className={`chip${visibility === v ? " active" : ""}`} aria-pressed={visibility === v} onClick={() => setVisibility(v)}>{t(`feed.${v}`)}</button>)}</div>
        </div>
        <div className="stack-1">
          <div className="faint xs bold">{t("postMenu.postSettings")}</div>
          <Toggle label={t("postMenu.allowComments")} checked={allowComments} onChange={setAllowComments} />
          {media && <Toggle label={t("postMenu.allowDownload")} hint={t("postMenu.allowDownloadHint")} checked={allowDownload} onChange={setAllowDownload} />}
        </div>
        {err && <div className="alert alert-error" role="alert">{err}</div>}
        <div className="row">
          <button className="btn btn-ghost grow" onClick={onClose}>{t("common.cancel")}</button>
          <button className="btn btn-primary grow" disabled={busy} onClick={save}>{busy ? <Spinner /> : t("common.save")}</button>
        </div>
      </div>
    </Modal>
  );
}

export type PostMenuOptions = {
  post: Post;
  setPost: (fn: (p: Post) => Post) => void;
  /** يزيل المنشور من القائمة الحالية (حذف، غير مهتم) */
  onRemoved?: (id: string) => void;
  /** يخفي كل منشورات المؤلف من القائمة الحالية (حظر أو كتم) */
  onAuthorHidden?: (authorId: string) => void;
  /** بعد حفظ تعديل المنشور (مثلاً لتحدّث صفحة المنشور حالة التعليقات) */
  onEdited?: (p: Post) => void;
};

/**
 * قائمة خيارات المنشور ونافذة المشاركة والتنزيل والتعديل — مشتركة بين بطاقة المنشور وصفحة الريلز (مثل التطبيق).
 * كل إجراء يمر بالخادم الذي يتحقق من الصلاحية، والواجهة تعرض النتيجة الفعلية.
 */
export function usePostMenu({ post, setPost, onRemoved, onAuthorHidden, onEdited }: PostMenuOptions) {
  const { t } = useI18n();
  const { user } = useAuth();
  const toast = useToast();
  const nav = useNavigate();
  const [menu, setMenu] = useState<null | "main" | "report" | "mute">(null);
  const [sharing, setSharing] = useState(false);
  const [editing, setEditing] = useState(false);
  const [why, setWhy] = useState<string[] | null>(null);
  const [dl, setDl] = useState<number | null>(null);
  const ctl = useRef<AbortController | null>(null);
  const sp = post.sponsored as { campaignId: string } | undefined;
  const realId: string = post.postId ?? post.id;
  const a = post.author ?? {};
  const mine = !!user && user.id === a.id;
  const name = a.displayName ?? a.username ?? "";
  const hideAuthor = (id: string) => (onAuthorHidden ?? (() => onRemoved?.(post.id)))(id);

  const run = async (fn: () => Promise<unknown>, done?: string) => { try { await fn(); if (done) toast(done); return true; } catch (e) { toast(errorText(e, t)); return false; } };
  const togglePin = async () => {
    const was = !!post.pinned;
    setPost((p) => ({ ...p, pinned: !was }));
    if (!(await run(() => api(`/posts/${realId}/pin`, { method: was ? "DELETE" : "POST" }), t(was ? "postMenu.unpinnedToast" : "postMenu.pinnedToast")))) setPost((p) => ({ ...p, pinned: was }));
  };
  const download = async () => {
    if (dl !== null) return;
    const c = new AbortController(); ctl.current = c;
    setDl(0);
    try {
      await downloadPost(realId, (p) => setDl(p), c.signal, (s) => toast(t(s === "preparing" ? "reels.mixPreparing" : s === "watermark" ? "reels.wmPreparing" : "reels.mixFallback")));
      toast(t("postMenu.downloadedWeb"));
    } catch (e) {
      if (c.signal.aborted) return;
      toast(e instanceof DownloadPreparing ? t("reels.wmLater") : e instanceof Error && !("status" in e) ? t("postMenu.downloadFailed") : errorText(e, t));
    } finally { ctl.current = null; setDl(null); }
  };
  const remove = async () => {
    if (!window.confirm(`${t("feed.deletePost")}\n\n${(post.body ?? "").slice(0, 80)}`)) return;
    if (await run(() => api(`/posts/${realId}`, { method: "DELETE" }), t("feed.deleted"))) onRemoved?.(post.id);
  };
  const block = async () => {
    if (!window.confirm(`${t("postMenu.block", { name })}\n\n${t("postMenu.blockConfirm")}`)) return;
    if (await run(() => api(`/users/${a.id}/block`, { method: "POST" }), t("postMenu.blocked"))) hideAuthor(a.id);
  };
  const restrict = async () => {
    if (!window.confirm(`${t("safety.restrict", { name })}\n\n${t("safety.restrictHint")}`)) return;
    await run(() => api(`/users/${a.id}/restrict`, { method: "POST" }), t("safety.restricted"));
  };
  const hide = async () => { if (await run(() => api(`/posts/${realId}/hide`, { method: "POST" }), t("safety.hiddenToast"))) onRemoved?.(post.id); };
  const notInterested = async () => {
    // إعلان: رأي في الإعلان نفسه؛ منشور: لا يُعرض مجدداً في الخلاصات
    const ok = await run(() => (sp ? api(`/ads/${sp.campaignId}/feedback`, { body: { reason: "irrelevant" } }) : api(`/posts/${realId}/not-interested`, { method: "POST" })));
    if (ok) onRemoved?.(post.id);
  };
  const showWhy = async () => {
    if (sp) { try { const r = await api<{ reasons: string[]; sponsor: string }>(`/ads/${sp.campaignId}/why`); setWhy([r.sponsor, ...r.reasons]); } catch (e) { toast(errorText(e, t)); } }
    else setWhy([t(`feed.reasons.${post.reason ?? "popular"}`)]);
  };

  const canPin = mine && post.status === "published" && !post.communityId && !isPureRepost(post);
  const canDownload = !sp && (mine || post.allowDownload !== false) && hasSavableMedia(post);
  const actions: SheetAction[] = [
    ...(post.reason || sp ? [{ label: t("feed.why"), icon: "info", onSelect: showWhy }] : []),
    ...(mine && !isPureRepost(post) ? [{ label: t("postMenu.edit"), icon: "edit", onSelect: () => setEditing(true) }] : []),
    ...(canPin ? [{ label: t(post.pinned ? "postMenu.unpin" : "postMenu.pin"), icon: "pin", onSelect: togglePin }] : []),
    ...(!sp ? [{ label: t("postMenu.copyLink"), icon: "link", onSelect: async () => { toast(t((await copyText(postUrl(realId))) ? "postMenu.linkCopied" : "common.error")); } }] : []),
    ...(canDownload ? [{ label: t("postMenu.download"), icon: "download", onSelect: download }] : []),
    ...(!mine && user ? [
      ...(onRemoved && !sp ? [{ label: t("safety.hidePost"), icon: "eye", onSelect: hide }] : []),
      ...(onRemoved ? [{ label: t("feed.notInterested"), icon: "eye", onSelect: notInterested }] : []),
      ...(!sp && a.id ? [
        { label: t("safety.mute", { name }), icon: "volume-off", onSelect: () => setMenu("mute") },
        { label: t("safety.restrict", { name }), icon: "shield", onSelect: restrict },
        { label: t("postMenu.block", { name }), icon: "block", destructive: true, onSelect: block },
      ] : []),
      ...(!sp ? [{ label: t("common.report"), icon: "flag", destructive: true, onSelect: () => setMenu("report") }] : []),
    ] : []),
    ...(mine ? [{ label: t("feed.deletePost"), icon: "trash", destructive: true, onSelect: remove }] : []),
  ];

  const node: ReactNode = (
    <>
      {menu === "main" && <ActionSheet title={t("postMenu.options")} actions={actions} onClose={() => setMenu(null)} />}
      {menu === "report" && <ReportFlow targetType={post.type === "reel" ? "reel" : "post"} targetId={realId} onClose={() => setMenu(null)} />}
      {menu === "mute" && <MuteSheet userId={a.id} name={name} onClose={() => setMenu(null)} onDone={(m) => { if (m?.posts) hideAuthor(a.id); }} />}
      {sharing && <ShareSheet postId={realId} onClose={() => setSharing(false)} onShared={() => setPost((p) => ({ ...p, counts: p.counts ? { ...p.counts, shares: (p.counts.shares ?? 0) + 1 } : p.counts }))} />}
      {editing && <EditPost post={post} onClose={() => setEditing(false)} onSaved={(np) => { setEditing(false); setPost((p) => ({ ...p, body: np.body, visibility: np.visibility, allowComments: np.allowComments, allowDownload: np.allowDownload })); onEdited?.(np); toast(t("postMenu.updated")); }} />}
      {why && <Modal title={t("feed.why")} onClose={() => setWhy(null)}><ul className="stack-1" style={{ margin: 0, paddingInlineStart: 20 }}>{why.map((w, i) => <li key={i}>{w.includes("_") ? w.replace(/_/g, " ") : w}</li>)}</ul><p className="faint small" style={{ marginTop: 16 }}><Link to="/settings">{t("settings.personalization")}</Link></p></Modal>}
      {dl !== null && createPortal(
        <div className="dl-pill" role="status" aria-live="polite" data-testid="download-progress">
          <Icon name="download" size={16} />
          <span>{t("postMenu.downloading", { p: Math.round(dl * 100) })}</span>
          <button className="icon-btn" onClick={() => ctl.current?.abort()} aria-label={t("upload.cancel")}><Icon name="x" size={16} /></button>
        </div>, document.body)}
    </>
  );
  return {
    openMenu: () => { if (!user) { nav("/login"); return; } setMenu("main"); },
    openShare: () => { if (!user) { nav("/login"); return; } setSharing(true); },
    node, mine, realId,
  };
}
