import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useI18n } from "../../lib/i18n";
import { api } from "../../lib/api";
import { errorText } from "../../lib/errors";
import { Modal, Sheet, useToast } from "../ui";
import { Icon } from "../Icon";

/** خيارات الرسالة التالية: الحماية (عدد مرات الفتح ومدة العرض) والحذف بعد الفتح أو بعد الإرسال */
export type MsgOpts = { viewLimit: number | null; viewSeconds: number; expireAfterOpenSec: number | null; ttlSec: number | null };
export const NO_OPTS: MsgOpts = { viewLimit: null, viewSeconds: 10, expireAfterOpenSec: null, ttlSec: null };
export const hasOpts = (o: MsgOpts) => o.viewLimit != null || o.expireAfterOpenSec != null || o.ttlSec != null;
/** جسم الطلب الذي يُضاف إلى الرسالة (الخادم يتحقق من كل القيم ويحسب أوقات الانتهاء بنفسه) */
export function optsPayload(o: MsgOpts): Record<string, unknown> {
  const prot = o.viewLimit != null || o.expireAfterOpenSec != null;
  return { ...(prot ? { ephemeral: { viewLimit: o.viewLimit, viewSeconds: o.viewSeconds, expireAfterOpenSec: o.expireAfterOpenSec } } : {}), ...(o.ttlSec ? { ttlSec: o.ttlSec } : {}) };
}

const PRESETS: Array<[number, string]> = [[10, "s10"], [30, "s30"], [60, "m1"], [300, "m5"], [3600, "h1"], [86400, "h24"], [7 * 86400, "d7"]];
/** مدة مقروءة: من القائمة المعروفة، وإلا دقائق/ساعات/أيام */
export function durText(sec: number, t: (k: string, v?: Record<string, string | number>) => string) {
  const p = PRESETS.find(([s]) => s === sec);
  if (p) return t(`smart.${p[1]}`);
  if (sec < 60) return t("smart.sec", { n: sec });
  if (sec < 3600) return `${Math.round(sec / 60)} min`;
  if (sec < 86400) return `${Math.round(sec / 3600)} h`;
  return `${Math.round(sec / 86400)} d`;
}
/** عدّاد تنازلي mm:ss أو h:mm:ss */
export function clock(ms: number) {
  const s = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}` : `${m}:${String(r).padStart(2, "0")}`;
}

export function Choice<T>({ label, value, items, onChange, testid }: { label: string; value: T; items: Array<[T, string]>; onChange: (v: T) => void; testid: string }) {
  return (
    <div className="stack-1" style={{ gap: 6 }}>
      <b className="small">{label}</b>
      <div className="chip-row" role="radiogroup" aria-label={label} data-testid={testid} style={{ flexWrap: "wrap", overflow: "visible", marginBottom: 0 }}>
        {items.map(([v, l]) => <button key={String(v)} type="button" role="radio" aria-checked={v === value} className={`chip ${v === value ? "active" : ""}`} onClick={() => onChange(v)}>{l}</button>)}
      </div>
    </div>
  );
}

/** لوح خيارات الرسالة في شريط الكتابة (بلا ازدحام: زر واحد يفتحه) */
export function MessageOptionsSheet({ value, onChange, onClose, extra }: { value: MsgOpts; onChange: (o: MsgOpts) => void; onClose: () => void; extra?: React.ReactNode }) {
  const { t } = useI18n();
  const [o, setO] = useState(value);
  const [customV, setCustomV] = useState("");
  const [customT, setCustomT] = useState("");
  const viewsItems: Array<[number | null, string]> = [[null, t("smart.off")], [1, t("smart.once")], [2, t("smart.nViews", { n: 2 })], [3, t("smart.nViews", { n: 3 })], [5, t("smart.nViews", { n: 5 })]];
  const after: Array<[number | null, string]> = [[null, t("smart.off")], [30, t("smart.s30")], [60, t("smart.m1")], [300, t("smart.m5")], [3600, t("smart.h1")], [86400, t("smart.h24")]];
  const ttl: Array<[number | null, string]> = [[null, t("smart.off")], ...PRESETS.map(([s, k]) => [s, t(`smart.${k}`)] as [number, string])];
  const prot = o.viewLimit != null || o.expireAfterOpenSec != null;
  const apply = () => { onChange(o); onClose(); };
  return (
    <Sheet title={t("smart.options")} onClose={onClose} footer={
      <div className="row" style={{ gap: 8, justifyContent: "flex-end" }}>
        {hasOpts(o) && <button type="button" className="btn btn-ghost" onClick={() => { onChange(NO_OPTS); onClose(); }} data-testid="opts-clear">{t("smart.clear")}</button>}
        <button type="button" className="btn btn-primary" onClick={apply} data-testid="opts-done">{t("smart.done")}</button>
      </div>}>
      <div className="stack-2" data-testid="msg-options">
        {extra}
        <div className="row small muted" style={{ gap: 6 }}><Icon name="lock" size={16} /> {t("smart.protect")}</div>
        <Choice label={t("smart.views")} testid="opt-views" value={viewsItems.some(([v]) => v === o.viewLimit) ? o.viewLimit : -1} items={[...viewsItems, [-1, t("smart.custom")]]}
          onChange={(v) => setO({ ...o, viewLimit: v === -1 ? Math.min(100, Math.max(1, Number(customV) || 10)) : v })} />
        {o.viewLimit != null && !viewsItems.some(([v]) => v === o.viewLimit) && (
          <input className="input" type="number" min={1} max={100} inputMode="numeric" aria-label={t("smart.customViews")} placeholder={t("smart.customViews")} value={customV || String(o.viewLimit)}
            onChange={(e) => { setCustomV(e.target.value); const n = Math.round(Number(e.target.value)); if (n >= 1 && n <= 100) setO({ ...o, viewLimit: n }); }} data-testid="opt-views-custom" />
        )}
        <Choice label={t("smart.afterOpen")} testid="opt-after-open" value={o.expireAfterOpenSec} items={after} onChange={(v) => setO({ ...o, expireAfterOpenSec: v })} />
        {prot && <Choice label={t("smart.viewTime")} testid="opt-view-time" value={o.viewSeconds} items={[5, 10, 30, 60].map((n) => [n, t("smart.sec", { n })] as [number, string])} onChange={(v) => setO({ ...o, viewSeconds: v })} />}
        <Choice label={t("smart.afterSend")} testid="opt-ttl" value={ttl.some(([v]) => v === o.ttlSec) ? o.ttlSec : -1} items={[...ttl, [-1, t("smart.custom")]]}
          onChange={(v) => setO({ ...o, ttlSec: v === -1 ? Math.max(1, Number(customT) || 15) * 60 : v })} />
        {o.ttlSec != null && !ttl.some(([v]) => v === o.ttlSec) && (
          <input className="input" type="number" min={1} max={10080} inputMode="numeric" aria-label={t("smart.customMin")} placeholder={t("smart.customMin")} value={customT || String(Math.round(o.ttlSec / 60))}
            onChange={(e) => { setCustomT(e.target.value); const n = Math.round(Number(e.target.value)); if (n >= 1 && n <= 10080) setO({ ...o, ttlSec: n * 60 }); }} data-testid="opt-ttl-custom" />
        )}
        {prot && <p className="xs muted" style={{ margin: 0 }}><Icon name="info" size={12} /> {t("smart.screenshotNote")}</p>}
      </div>
    </Sheet>
  );
}

/** شريط صغير فوق حقل الكتابة يذكّر بأن الرسالة التالية محمية أو مؤقتة */
export function OptsChip({ o, onEdit, onClear }: { o: MsgOpts; onEdit: () => void; onClear: () => void }) {
  const { t } = useI18n();
  if (!hasOpts(o)) return null;
  const parts = [
    o.viewLimit != null ? (o.viewLimit === 1 ? t("smart.once") : t("smart.nViews", { n: o.viewLimit })) : null,
    o.expireAfterOpenSec ? `${t("smart.afterOpen")}: ${durText(o.expireAfterOpenSec, t)}` : null,
    o.ttlSec ? `${t("smart.afterSend")}: ${durText(o.ttlSec, t)}` : null,
  ].filter(Boolean);
  return (
    <div className="row between small composer-ctx opts-chip" data-testid="opts-chip">
      <button type="button" className="row grow" style={{ gap: 6, background: "none", border: 0, color: "inherit", minWidth: 0, textAlign: "start" }} onClick={onEdit}>
        <Icon name="lock" size={14} /><span className="ellipsis">{parts.join(" · ")}</span>
      </button>
      <button type="button" className="btn btn-sm" onClick={onClear} aria-label={t("smart.clear")}>×</button>
    </div>
  );
}

type Eph = { viewLimit: number | null; viewSeconds: number; expireAfterOpenSec: number | null; contentKind: string; durationMs: number | null; myOpens: number; remaining: number | null; openedBy?: Array<{ userId: string; opens: number }> };
type Opened = { id: string; opens: number; remaining: number | null; viewSeconds: number; expiresAt: string | null; content: { kind: string; body: string | null; media: { kind: string; urls: Record<string, string>; durationMs?: number | null } | null; meta: { voice?: boolean; durationMs?: number } } };

/** فقاعة الرسالة المحمية: لا محتوى فيها، فقط نوعها وحالة الفتح وزر الفتح */
export function EphemeralBubble({ m, onOpened }: { m: { id: string; mine?: boolean; ephemeral: Eph }; onOpened: (r: Opened) => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const e = m.ephemeral;
  const [ask, setAsk] = useState(false);
  const [view, setView] = useState<Opened | null>(null);
  const busy = useRef(false);
  const used = !m.mine && e.remaining === 0;
  const media = e.contentKind === "video" || e.contentKind === "voice" || e.contentKind === "audio";
  const open = async () => {
    if (busy.current) return;
    busy.current = true; setAsk(false);
    try {
      // مفتاح جديد لكل محاولة: إعادة الطلب نفسه بعد انقطاع لا تستهلك مرة إضافية
      const r = await api<Opened>(`/messages/${m.id}/open`, { body: { key: crypto.randomUUID() } });
      setView(r); onOpened(r);
    } catch (err) { toast(errorText(err, t)); } finally { busy.current = false; }
  };
  const openedCount = (e.openedBy ?? []).length;
  const status = m.mine ? (openedCount ? (openedCount > 1 ? t("smart.openedBy", { n: openedCount }) : t("smart.opened")) : t("smart.notOpened"))
    : used ? t("smart.consumed") : e.remaining != null ? t("smart.remaining", { n: e.remaining, total: e.viewLimit ?? 0 }) : t("smart.untilExpiry");
  return (
    <>
      <button type="button" className={`eph-bubble ${used ? "used" : ""}`} disabled={used} onClick={() => (m.mine ? void open() : setAsk(true))} data-testid="eph-bubble"
        aria-label={`${t(`smart.k_${e.contentKind}`)} · ${status}`}>
        <span className="eph-icon" aria-hidden="true"><Icon name={used ? "check" : "lock"} size={20} /></span>
        <span className="stack" style={{ gap: 2, minWidth: 0, textAlign: "start" }}>
          <b className="small">{t(`smart.k_${e.contentKind}`)}</b>
          <span className="xs eph-status" data-testid="eph-status">{!m.mine && !used ? `${t("smart.tapOpen")} · ` : ""}{status}</span>
        </span>
      </button>
      {ask && (
        <Modal title={t("smart.confirmTitle")} onClose={() => setAsk(false)}>
          <div className="stack-2">
            <p style={{ margin: 0 }}>{media ? t("smart.confirmMedia") : e.remaining === 1 ? t("smart.confirmOnce", { s: e.viewSeconds }) : e.remaining != null ? t("smart.confirmN", { n: e.remaining, s: e.viewSeconds }) : ""}</p>
            {e.expireAfterOpenSec && !e.myOpens && <p className="small muted" style={{ margin: 0 }}>{t("smart.confirmTimed", { d: durText(e.expireAfterOpenSec, t) })}</p>}
            <p className="xs muted" style={{ margin: 0 }}>{t("smart.noDownload")}</p>
            <div className="row" style={{ justifyContent: "flex-end", gap: 8 }}>
              <button className="btn btn-ghost" onClick={() => setAsk(false)}>{t("common.cancel")}</button>
              <button className="btn btn-primary" onClick={() => void open()} data-testid="eph-confirm">{t("smart.open")}</button>
            </div>
          </div>
        </Modal>
      )}
      {view && <SecureViewer data={view} onClose={() => setView(null)} />}
    </>
  );
}

/**
 * العارض الآمن: يعرض المحتوى لمدة محددة ثم يغلق. لا أزرار تنزيل، ولا قائمة النقر الأيمن، ولا سحب للصورة،
 * ويُخفى المحتوى حين تفقد النافذة التركيز. لا يمنع ذلك تصوير الشاشة في المتصفح (لا توجد طريقة موثوقة لذلك).
 */
export function SecureViewer({ data, onClose }: { data: Opened; onClose: () => void }) {
  const { t } = useI18n();
  const c = data.content;
  const timed = !(c.media && (c.media.kind === "video" || c.media.kind === "audio"));
  const total = data.viewSeconds * 1000;
  const [left, setLeft] = useState(total);
  const [hidden, setHidden] = useState(document.hidden);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    if (!timed) return;
    const end = Date.now() + total;
    const tm = setInterval(() => { const l = end - Date.now(); setLeft(l); if (l <= 0) closeRef.current(); }, 200);
    return () => clearInterval(tm);
  }, [timed, total]);
  useEffect(() => {
    const vis = () => setHidden(document.hidden);
    const blur = () => setHidden(true), focus = () => setHidden(document.hidden);
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") closeRef.current(); if ((e.ctrlKey || e.metaKey) && ["s", "p", "c"].includes(e.key.toLowerCase())) e.preventDefault(); };
    document.addEventListener("visibilitychange", vis); window.addEventListener("blur", blur); window.addEventListener("focus", focus); window.addEventListener("keydown", key);
    return () => { document.removeEventListener("visibilitychange", vis); window.removeEventListener("blur", blur); window.removeEventListener("focus", focus); window.removeEventListener("keydown", key); };
  }, []);
  const src = c.media ? (c.media.urls.mp4 ?? c.media.urls.audio ?? c.media.urls.lg ?? c.media.urls.md ?? Object.values(c.media.urls)[0]) : undefined;
  return createPortal(
    <div className="secure-viewer" role="dialog" aria-modal="true" aria-label={t("smart.protectedMsg")} onContextMenu={(e) => e.preventDefault()} data-testid="secure-viewer">
      <div className="sv-top">
        {timed && <div className="sv-bar" aria-hidden="true"><span style={{ width: `${Math.max(0, (left / total) * 100)}%` }} /></div>}
        <div className="row between" style={{ gap: 8 }}>
          <span className="row xs" style={{ gap: 6 }}><Icon name="lock" size={14} />{timed ? t("smart.closesIn", { s: clock(left) }) : t("smart.protectedMsg")}{data.remaining != null ? ` · ${t("smart.remaining", { n: data.remaining, total: data.opens + data.remaining })}` : ""}</span>
          <button className="icon-btn" onClick={onClose} aria-label={t("smart.close")} data-testid="sv-close"><Icon name="x" /></button>
        </div>
      </div>
      <div className={`sv-body ${hidden ? "sv-hidden" : ""}`} onDragStart={(e) => e.preventDefault()}>
        {c.media?.kind === "image" && src && <img src={src} alt="" draggable={false} />}
        {c.media?.kind === "video" && src && <video data-media="" src={src} autoPlay playsInline controls controlsList="nodownload noplaybackrate noremoteplayback" disablePictureInPicture onEnded={onClose} />}
        {c.media?.kind === "audio" && src && <OncePlayer src={src} durationMs={c.meta.durationMs ?? c.media.durationMs ?? 0} onEnded={onClose} />}
        {c.media && !["image", "video", "audio"].includes(c.media.kind) && <p className="muted">{t("smart.noDownload")}</p>}
        {c.body && <p className="sv-text" dir="auto">{c.body}</p>}
      </div>
      <p className="xs muted sv-note">{t("smart.screenshotNote")}</p>
    </div>,
    document.body,
  );
}

/** مشغل صوت لمرة واحدة: تشغيل حتى النهاية بلا تقديم أو تنزيل */
function OncePlayer({ src, durationMs, onEnded }: { src: string; durationMs: number; onEnded: () => void }) {
  const { t } = useI18n();
  const a = useRef<HTMLAudioElement>(null);
  const [pos, setPos] = useState(0);
  const [playing, setPlaying] = useState(false);
  const dur = durationMs / 1000 || 1;
  return (
    <div className="sv-voice" data-testid="sv-voice">
      <audio ref={a} src={src} autoPlay onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onTimeUpdate={(e) => setPos(e.currentTarget.currentTime)} onEnded={onEnded} />
      <button type="button" className="icon-btn sv-play" onClick={() => (a.current?.paused ? a.current.play().catch(() => {}) : a.current?.pause())} aria-label={playing ? t("chat.pause") : t("chat.play")}><Icon name={playing ? "pause" : "play"} size={26} /></button>
      <div className="sv-track" aria-hidden="true"><span style={{ width: `${Math.min(100, (pos / dur) * 100)}%` }} /></div>
      <span className="xs">{clock((dur - pos) * 1000)}</span>
    </div>
  );
}

/** شارة الحذف التلقائي: الوقت المتبقي قبل حذف الرسالة */
export function TtlBadge({ expiresAt, now }: { expiresAt: string; now: number }) {
  const { t } = useI18n();
  const ms = new Date(expiresAt).getTime() - now;
  if (ms <= 0) return null;
  return <span className="row xs ttl-badge" title={t("smart.expiresIn", { d: clock(ms) })} data-testid="ttl-badge"><Icon name="clock" size={11} />{clock(ms)}</span>;
}
