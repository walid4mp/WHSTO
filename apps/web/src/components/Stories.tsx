import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useI18n } from "../lib/i18n";
import { api } from "../lib/api";
import { errorText } from "../lib/errors";
import { Avatar, useToast } from "./ui";
import { Icon } from "./Icon";
import { checkFile, uploadReady } from "../lib/uploads";
import { isReduced } from "../lib/motion";
import { stagger } from "./motion";

/** نفس تفاعلات التطبيق */
const REACTIONS = ["❤️", "🔥", "😂", "😮", "😢", "👏"];

type Group = { author: { id: string; username: string; displayName: string; avatarUrl: string | null }; stories: Array<Record<string, any>>; hasUnseen: boolean; isSelf: boolean };

function Viewer({ groups, start, onClose, viaTransition }: { groups: Group[]; start: number; onClose: () => void; viaTransition?: boolean }) {
  const { t } = useI18n();
  const toast = useToast();
  const [gi, setGi] = useState(start);
  const [si, setSi] = useState(() => Math.max(0, groups[start].stories.findIndex((s) => !s.seen)));
  const [pct, setPct] = useState(0);
  const [reply, setReply] = useState("");
  const [paused, setPaused] = useState(false);
  const [floats, setFloats] = useState<Array<{ k: number; emoji: string; x: number }>>([]);
  const floatSeq = useRef(0);
  const g = groups[gi], s = g?.stories[si];
  const next = () => { if (si + 1 < g.stories.length) setSi(si + 1); else if (gi + 1 < groups.length) { setGi(gi + 1); setSi(0); } else onClose(); };
  const prev = () => { if (si > 0) setSi(si - 1); else if (gi > 0) { setGi(gi - 1); setSi(0); } };
  useEffect(() => { if (s && !g.isSelf) api(`/stories/${s.id}/view`, { method: "POST" }).catch(() => {}); setPct(0); }, [s?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!s || paused || s.type === "video") return;
    const iv = setInterval(() => setPct((p) => { if (p >= 100) { next(); return 0; } return p + 2; }), 100);
    return () => clearInterval(iv);
  }); // eslint-disable-line react-hooks/exhaustive-deps
  if (!s) return null;
  const send = async () => { try { await api(`/stories/${s.id}/reply`, { body: { body: reply } }); setReply(""); toast(t("common.done")); } catch (e) { toast(errorText(e, t)); } };
  // التفاعل يطفو للأعلى فوراً ثم يؤكده الخادم (كما في التطبيق)
  const react = async (r: string) => {
    const k = ++floatSeq.current;
    if (!isReduced()) setFloats((f) => [...f.slice(-6), { k, emoji: r, x: 30 + ((k * 23) % 40) }]);
    try { await api(`/stories/${s.id}/react`, { body: { reaction: r } }); toast(r); } catch (e) { toast(errorText(e, t)); }
  };
  return (
    <div className="story-viewer" role="dialog" aria-modal="true" data-vt={viaTransition ? "" : undefined} onKeyDown={(e) => e.key === "Escape" && onClose()}>
      <div className="story-frame" style={{ background: s.background ?? "var(--surface)" }}>
        <div className="story-progress">{g.stories.map((x, i) => <span key={x.id}><i style={{ width: i < si ? "100%" : i === si ? `${pct}%` : 0 }} /></span>)}</div>
        <div className="row-2" style={{ position: "absolute", top: 20, insetInline: 12, zIndex: 2 }}>
          <Avatar src={g.author.avatarUrl} name={g.author.displayName} size={32} /><span className="bold grow">{g.author.displayName}</span>
          <button className="icon-btn" onClick={onClose} aria-label={t("common.close")}><Icon name="x" /></button>
        </div>
        {s.media?.kind === "video" ? <video key={s.id} className="story-media" src={s.media.urls.mp4} autoPlay playsInline onEnded={next} style={{ width: "100%", height: "100%", objectFit: "contain" }} />
          : s.media ? <img key={s.id} className="story-media" src={s.media.urls.lg ?? s.media.urls.md} alt="" style={{ width: "100%", height: "100%", objectFit: "contain" }} />
          : <div key={s.id} className="h2 story-media" style={{ padding: 32, textAlign: "center" }} dir="auto">{s.text}</div>}
        <button aria-label="prev" onClick={prev} style={{ position: "absolute", insetBlock: 60, insetInlineStart: 0, width: "30%", background: "none", border: 0 }} />
        <button aria-label="next" onClick={next} style={{ position: "absolute", insetBlock: 60, insetInlineEnd: 0, width: "30%", background: "none", border: 0 }} />
        {!g.isSelf && <div className="story-reacts">{REACTIONS.map((r) => <button key={r} type="button" onClick={() => react(r)} aria-label={r}>{r}</button>)}</div>}
        <div className="fx-floats" aria-hidden="true">{floats.map((f) => <span key={f.k} className="fx-float" data-testid="story-float" style={{ insetInlineStart: `${f.x}%` }} onAnimationEnd={() => setFloats((x) => x.filter((y) => y.k !== f.k))}>{f.emoji}</span>)}</div>
        {!g.isSelf && s.allowReplies !== false && <div className="row" style={{ position: "absolute", bottom: 12, insetInline: 12 }}>
          <input className="input" style={{ height: 40, borderRadius: 20, background: "rgba(0,0,0,.5)" }} placeholder={t("stories.reply")} value={reply} onFocus={() => setPaused(true)} onBlur={() => setPaused(false)} onChange={(e) => setReply(e.target.value)} onKeyDown={(e) => e.key === "Enter" && reply.trim() && send()} />
          <button className="icon-btn" disabled={!reply.trim()} onClick={send} aria-label={t("common.send")}><Icon name="send" /></button>
        </div>}
      </div>
    </div>
  );
}

export default function Stories() {
  const { t } = useI18n();
  const toast = useToast();
  const [groups, setGroups] = useState<Group[] | null>(null);
  const [open, setOpen] = useState<{ i: number; vt: boolean } | null>(null);
  /**
   * فتح القصة: حيث يدعم المتصفح View Transitions تتمدد صورة صاحب القصة إلى إطار العارض (انتقال عنصر مشترك)،
   * وإلا يظهر العارض بتكبير ناعم من CSS. لا انتقال عند الحركة المخففة.
   */
  const openAt = (i: number, el: HTMLElement) => {
    const doc = document as Document & { startViewTransition?: (cb: () => void) => { finished: Promise<void> } };
    if (!doc.startViewTransition || isReduced()) { setOpen({ i, vt: false }); return; }
    el.style.setProperty("view-transition-name", "story-open");
    const vt = doc.startViewTransition(() => { el.style.removeProperty("view-transition-name"); flushSync(() => setOpen({ i, vt: true })); });
    vt.finished.catch(() => {}).finally(() => el.style.removeProperty("view-transition-name"));
  };
  const [busy, setBusy] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const load = () => api<{ items: Group[] }>("/stories/feed").then((r) => setGroups(r.items)).catch(() => setGroups([]));
  useEffect(() => { load(); }, []);
  const [pct, setPct] = useState<number | null>(null);
  const add = async (f?: File) => {
    if (file.current) file.current.value = "";
    if (!f || busy) return;
    // فيديو أطول من 60 ثانية أو ملف كبير أو نوع غير مدعوم: يُرفض قبل الرفع برسالة واضحة
    const bad = await checkFile(f, "story");
    if (bad) { toast(errorText(bad, t)); return; }
    setBusy(true); setPct(0);
    try {
      const m = await uploadReady(f, { purpose: "story" }, { onProgress: (p) => setPct(p) });
      setPct(null);
      // القصة تُنشأ فقط بعد حفظ الملف وتجهيزه؛ المفتاح يمنع قصة مكررة عند إعادة المحاولة
      await api("/stories", { body: { type: m.kind === "video" ? "video" : "image", mediaId: m.id, audience: "followers", clientKey: crypto.randomUUID() } });
      await load();
      toast(t("stories.published"));
    } catch (e) { toast(errorText(e, t)); } finally { setBusy(false); setPct(null); }
  };
  if (!groups) return <div className="stories">{[0, 1, 2, 3].map((i) => <div key={i} className="skeleton" style={{ width: 64, height: 64, borderRadius: "50%", flex: "none" }} />)}</div>;
  return (
    <>
      <div className="stories" aria-label="stories">
        <input ref={file} type="file" hidden accept="image/*,video/*" onChange={(e) => add(e.target.files?.[0])} />
        <button className="story-item appear-zoom" style={stagger(0)} onClick={() => file.current?.click()} disabled={busy}>
          <span className="avatar" style={{ width: 64, height: 64, border: "2px dashed var(--border-strong)" }}>{busy ? (pct !== null && pct < 1 ? <span style={{ fontSize: 12, fontWeight: 700 }}>{Math.round(pct * 100)}%</span> : <span className="spinner" />) : <Icon name="plus" />}</span>{busy ? (pct !== null && pct < 1 ? t("upload.uploading", { p: Math.round(pct * 100) }) : t("upload.processing")) : t("stories.add")}
        </button>
        {groups.map((g, i) => (
          <button key={g.author.id} className="story-item appear-zoom" style={stagger(i + 1)} onClick={(e) => openAt(i, e.currentTarget.querySelector<HTMLElement>(".avatar-ring") ?? e.currentTarget)}>
            <span className={`avatar-ring ${g.hasUnseen ? "" : "seen"}`}><Avatar src={g.author.avatarUrl} name={g.author.displayName} size={60} /></span>
            <span className="ellipsis" style={{ maxWidth: 72 }}>{g.isSelf ? t("stories.yours") : g.author.username}</span>
          </button>
        ))}
      </div>
      {open !== null && <Viewer groups={groups} start={open.i} viaTransition={open.vt} onClose={() => { setOpen(null); load(); }} />}
    </>
  );
}
