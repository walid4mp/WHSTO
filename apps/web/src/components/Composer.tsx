import { useRef, useState } from "react";
import { useI18n } from "../lib/i18n";
import { useAuth } from "../lib/auth";
import { PostLinkFields, linkBody, type PostLinkValue } from "./PostLink";
import { api } from "../lib/api";
import { errorText } from "../lib/errors";
import { useUploads, type UpItem } from "../lib/uploads";
import { Icon } from "./Icon";
import { Avatar } from "./ui";
import type { Post } from "./Post";
import { Toggle } from "./PostMenu";

/** للتوافق مع الشاشات التي تستورده من هنا */
export { waitReady } from "../lib/uploads";

/** مربع معاينة ملف قيد الرفع: نسبة التقدم، إعادة المحاولة، الإلغاء أو الحذف */
export function UploadThumb({ item, onRetry, onRemove, size = 96 }: { item: UpItem; onRetry: () => void; onRemove: () => void; size?: number }) {
  const { t } = useI18n();
  const busy = item.state === "preparing" || item.state === "uploading" || item.state === "processing";
  const pct = Math.round(item.progress * 100);
  const label = item.state === "uploading" ? t("upload.uploading", { p: pct }) : item.state === "preparing" ? t("upload.preparing")
    : item.state === "processing" ? t("upload.processing") : item.state === "ready" ? t("upload.ready") : t("upload.failed");
  return (
    <div data-upload-state={item.state} style={{ position: "relative", width: size, height: size, borderRadius: 12, overflow: "hidden", background: "var(--surface-2)", outline: item.state === "error" ? "2px solid var(--danger)" : undefined }}>
      {item.kind === "video" ? <video src={item.preview} muted playsInline preload="metadata" style={{ width: "100%", height: "100%", objectFit: "cover" }} /> : <img src={item.preview} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} />}
      {item.state === "error" && <button type="button" className="icon-btn" onClick={onRetry} aria-label={t("upload.retry")} title={t("upload.retry")} style={{ position: "absolute", top: size / 2 - 26, insetInlineStart: size / 2 - 18, width: 36, height: 36, background: "rgba(0,0,0,.7)" }}><Icon name="refresh" size={18} /></button>}
      <div style={{ position: "absolute", bottom: 0, insetInline: 0, background: "rgba(0,0,0,.65)", color: item.state === "error" ? "var(--danger)" : "#fff", fontSize: 11, textAlign: "center", padding: "2px 0" }} role="status">
        {busy && <span style={{ position: "absolute", top: 0, insetInlineStart: 0, height: 3, width: `${item.state === "processing" ? 100 : Math.max(4, pct)}%`, background: item.state === "processing" ? "var(--gold)" : "var(--purple)" }} />}
        {label}
      </div>
      <button type="button" className="icon-btn" style={{ position: "absolute", top: 0, insetInlineEnd: 0, width: 28, height: 28, background: "rgba(0,0,0,.6)" }} onClick={onRemove} aria-label={busy ? t("upload.cancel") : t("common.delete")} title={busy ? t("upload.cancel") : t("common.delete")}><Icon name="x" size={16} /></button>
    </div>
  );
}

export default function Composer({ onPosted, reel }: { onPosted: (p: Post) => void; reel?: boolean }) {
  const { t } = useI18n();
  const { user } = useAuth();
  const [body, setBody] = useState("");
  const up = useUploads(reel ? "reel" : "post", { max: reel ? 1 : 10 });
  const [poll, setPoll] = useState<string[] | null>(null);
  const [question, setQuestion] = useState("");
  const [visibility, setVis] = useState("public");
  // إعدادات المنشور: تبقى كما اختارها المستخدم للمنشورات التالية في الجلسة
  const [opts, setOpts] = useState(false);
  const [allowComments, setAllowComments] = useState(true);
  const [allowDownload, setAllowDownload] = useState(true);
  const [link, setLink] = useState<PostLinkValue>({ url: "", label: "" });
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  // قفل فوري ضد النقر المزدوج، ومفتاح مسودة يجعل إعادة الإرسال تعيد المنشور نفسه بدل نسخة ثانية
  const submitting = useRef(false);
  const draftKey = useRef(crypto.randomUUID());
  if (!user) return null;

  const pick = async (files: FileList | null) => {
    if (!files?.length) return;
    setErr(null);
    const bad = await up.add([...files], !!reel);
    if (bad) setErr(errorText(bad, t));
    if (file.current) file.current.value = "";
  };
  const ready = up.ready;
  const hasVideo = up.items.some((m) => m.kind === "video");
  const type = reel ? "reel" : poll ? "poll" : hasVideo ? "video" : up.items.length ? "photo" : "text";
  const can = !busy && !up.pending && (type === "poll" ? question.trim() && poll!.filter((o) => o.trim()).length >= 2 : type === "text" ? body.trim() : ready.length > 0);
  const submit = async () => {
    if (submitting.current) return;
    setErr(null);
    // لا ننشر أبداً دون الملفات التي اختارها المستخدم
    if (up.pending) { setErr(t("upload.waitUploads")); return; }
    if (up.failed.length) { setErr(t("upload.someFailed")); return; }
    if (hasVideo && up.items.length > 1) { setErr(t("mobile.mixedMedia")); return; }
    submitting.current = true;
    setBusy(t("feed.publishing"));
    try {
      const r = await api<{ post: Post }>("/posts", { body: { type, body, visibility, allowComments, allowDownload, ...(reel || hasVideo ? linkBody(link) : {}), clientKey: draftKey.current, mediaIds: ready.map((m) => m.media!.id), ...(poll ? { poll: { question, options: poll.filter((o) => o.trim()) } } : {}) } });
      setBody(""); up.reset(); setPoll(null); setQuestion(""); setLink({ url: "", label: "" });
      draftKey.current = crypto.randomUUID();
      onPosted(r.post);
    } catch (e) { setErr(errorText(e, t)); } finally { submitting.current = false; setBusy(null); }
  };
  const failMsg = up.failed[0] ? errorText(up.failed[0].error, t) : null;
  return (
    <div className="card" style={{ marginBottom: 16 }}>
      <div className="row-2" style={{ alignItems: "flex-start" }}>
        <Avatar src={user.avatarUrl} name={user.displayName} size={44} />
        <textarea className="textarea" style={{ background: "transparent", border: 0, minHeight: 56, padding: "10px 0" }} placeholder={t("feed.whatsNew")} value={body} maxLength={5000} onChange={(e) => setBody(e.target.value)} dir="auto" aria-label={t("feed.whatsNew")} />
      </div>
      {poll && <div className="stack-1" style={{ marginTop: 8 }}>
        <input className="input" placeholder={t("feed.pollQuestion")} value={question} onChange={(e) => setQuestion(e.target.value)} maxLength={300} />
        {poll.map((o, i) => <input key={i} className="input" placeholder={`${t("feed.option")} ${i + 1}`} value={o} maxLength={100} onChange={(e) => setPoll(poll.map((x, j) => (j === i ? e.target.value : x)))} />)}
        {poll.length < 6 && <button className="btn btn-ghost btn-sm" onClick={() => setPoll([...poll, ""])}>{t("feed.addOption")}</button>}
      </div>}
      {up.items.length > 0 && <div className="row wrap" style={{ marginTop: 12 }}>{up.items.map((m) => <UploadThumb key={m.key} item={m} onRetry={() => up.retry(m.key)} onRemove={() => up.remove(m.key)} />)}</div>}
      {failMsg && <div className="row wrap" style={{ marginTop: 12, gap: 8 }}><div className="alert alert-error" role="alert" style={{ flex: 1 }}>{failMsg}</div><button type="button" className="btn btn-ghost btn-sm" onClick={up.retryFailed}><Icon name="refresh" size={16} /> {t("upload.retryAll")}</button></div>}
      {reel && <div className="muted" style={{ fontSize: 12, marginTop: 8 }}>{t("upload.videoHint")}</div>}
      {opts && (
        <div className="stack-1" style={{ marginTop: 12 }} role="group" aria-label={t("postMenu.postSettings")}>
          <Toggle label={t("postMenu.allowComments")} checked={allowComments} onChange={setAllowComments} />
          {(reel || up.items.length > 0) && <Toggle label={t("postMenu.allowDownload")} hint={t("postMenu.allowDownloadHint")} checked={allowDownload} onChange={setAllowDownload} />}
          {(reel || hasVideo) && <PostLinkFields value={link} onChange={setLink} />}
        </div>
      )}
      {err && <div className="alert alert-error" style={{ marginTop: 12 }} role="alert">{err}</div>}
      <hr className="divider" />
      <div className="row between">
        <div className="row">
          <input ref={file} type="file" hidden accept={reel ? "video/*" : "image/*,video/*"} multiple={!reel} onChange={(e) => pick(e.target.files)} />
          <button className="icon-btn" onClick={() => file.current?.click()} disabled={!!poll} aria-label={t("feed.addMedia")} title={t("feed.addMedia")}><Icon name="image" /></button>
          {!reel && <button className={`icon-btn ${poll ? "active" : ""}`} onClick={() => setPoll(poll ? null : ["", ""])} disabled={up.items.length > 0} aria-label={t("feed.addPoll")} title={t("feed.addPoll")}><Icon name="poll" /></button>}
          <button type="button" className={`icon-btn ${opts ? "active" : ""}`} onClick={() => setOpts(!opts)} aria-expanded={opts} aria-label={t("postMenu.postSettings")} title={t("postMenu.postSettings")}><Icon name="settings" /></button>
          <select className="select" value={visibility} onChange={(e) => setVis(e.target.value)} aria-label={t("feed.visibility")} style={{ height: 32, width: "auto", padding: "0 8px", fontSize: 13 }}>
            {["public", "followers", "friends", "private"].map((v) => <option key={v} value={v}>{t(`feed.${v}`)}</option>)}
          </select>
        </div>
        <button className="btn btn-primary" disabled={!can} onClick={submit}>{busy ?? (up.pending ? t("upload.uploadingFiles") : t("feed.post"))}</button>
      </div>
    </div>
  );
}
