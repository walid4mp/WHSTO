import { useRef, useState } from "react";
import { useI18n } from "../lib/i18n";
import { useAuth } from "../lib/auth";
import { api, ApiError, upload } from "../lib/api";
import { errorText } from "../lib/errors";
import { Icon } from "./Icon";
import { Avatar } from "./ui";
import type { Post } from "./Post";

type Up = { id: string; kind: string; status: string; preview: string };
/** ينتظر انتهاء معالجة الوسائط على الخادم (تحويل الفيديو/الصور) */
export async function waitReady(id: string, timeoutMs = 180_000) {
  const t0 = Date.now();
  for (;;) {
    const { media } = await api<{ media: { status: string; failReason?: string } }>(`/media/${id}`);
    if (media.status === "ready") return true;
    // failReason: storage_unavailable (مشكلة حفظ في الخادم) أو media_failed (ملف تعذرت معالجته)
    if (media.status === "failed") throw new ApiError(422, media.failReason ?? "media_failed", "media_failed");
    if (Date.now() - t0 > timeoutMs) throw new ApiError(408, "media_not_ready", "media_timeout");
    await new Promise((r) => setTimeout(r, 1500));
  }
}

export default function Composer({ onPosted, reel }: { onPosted: (p: Post) => void; reel?: boolean }) {
  const { t } = useI18n();
  const { user } = useAuth();
  const [body, setBody] = useState("");
  const [media, setMedia] = useState<Up[]>([]);
  const [poll, setPoll] = useState<string[] | null>(null);
  const [question, setQuestion] = useState("");
  const [visibility, setVis] = useState("public");
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  if (!user) return null;

  const pick = async (files: FileList | null) => {
    if (!files?.length) return;
    setErr(null); setBusy(t("feed.processing"));
    try {
      for (const f of [...files].slice(0, 10 - media.length)) {
        const r = await upload(f, { purpose: "post" });
        setMedia((m) => [...m, { id: r.media.id, kind: r.media.kind, status: r.media.status, preview: URL.createObjectURL(f) }]);
        await waitReady(r.media.id);
        setMedia((m) => m.map((x) => (x.id === r.media.id ? { ...x, status: "ready" } : x)));
      }
    } catch (e) { setErr(errorText(e, t)); } finally { setBusy(null); if (file.current) file.current.value = ""; }
  };
  const type = reel ? "reel" : poll ? "poll" : media.some((m) => m.kind === "video") ? "video" : media.length ? "photo" : "text";
  const can = !busy && (type === "poll" ? question.trim() && poll!.filter((o) => o.trim()).length >= 2 : type === "text" ? body.trim() : media.length > 0 && media.every((m) => m.status === "ready"));
  const submit = async () => {
    setBusy(t("feed.publishing")); setErr(null);
    try {
      const r = await api<{ post: Post }>("/posts", { body: { type, body, visibility, mediaIds: media.map((m) => m.id), ...(poll ? { poll: { question, options: poll.filter((o) => o.trim()) } } : {}) } });
      setBody(""); setMedia([]); setPoll(null); setQuestion("");
      onPosted(r.post);
    } catch (e) { setErr(errorText(e, t)); } finally { setBusy(null); }
  };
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
      {media.length > 0 && <div className="row wrap" style={{ marginTop: 12 }}>{media.map((m) => (
        <div key={m.id} style={{ position: "relative", width: 96, height: 96, borderRadius: 12, overflow: "hidden", background: "var(--surface-2)" }}>
          {m.kind === "video" ? <video src={m.preview} muted style={{ width: "100%", height: "100%", objectFit: "cover" }} /> : <img src={m.preview} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} />}
          {m.status !== "ready" && <span className="spinner" style={{ position: "absolute", top: 36, insetInlineStart: 36 }} />}
          <button className="icon-btn" style={{ position: "absolute", top: 0, insetInlineEnd: 0, width: 28, height: 28, background: "rgba(0,0,0,.6)" }} onClick={() => setMedia(media.filter((x) => x.id !== m.id))} aria-label={t("common.delete")}><Icon name="x" size={16} /></button>
        </div>))}</div>}
      {err && <div className="alert alert-error" style={{ marginTop: 12 }} role="alert">{err}</div>}
      <hr className="divider" />
      <div className="row between">
        <div className="row">
          <input ref={file} type="file" hidden accept={reel ? "video/*" : "image/*,video/*"} multiple={!reel} onChange={(e) => pick(e.target.files)} />
          <button className="icon-btn" onClick={() => file.current?.click()} disabled={!!poll} aria-label={t("feed.addMedia")} title={t("feed.addMedia")}><Icon name="image" /></button>
          {!reel && <button className={`icon-btn ${poll ? "active" : ""}`} onClick={() => setPoll(poll ? null : ["", ""])} disabled={media.length > 0} aria-label={t("feed.addPoll")} title={t("feed.addPoll")}><Icon name="poll" /></button>}
          <select className="select" value={visibility} onChange={(e) => setVis(e.target.value)} aria-label={t("feed.visibility")} style={{ height: 32, width: "auto", padding: "0 8px", fontSize: 13 }}>
            {["public", "followers", "friends", "private"].map((v) => <option key={v} value={v}>{t(`feed.${v}`)}</option>)}
          </select>
        </div>
        <button className="btn btn-primary" disabled={!can} onClick={submit}>{busy ?? t("feed.post")}</button>
      </div>
    </div>
  );
}
