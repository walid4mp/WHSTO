import { useEffect, useRef, useState, type PointerEvent as RPointerEvent } from "react";
import { useI18n } from "../../lib/i18n";
import { Icon } from "../Icon";

/** 0:07 */
export const fmtDur = (ms: number) => { const s = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };

/** يضغط عينات مستوى الصوت إلى n عمود (0..100) */
export function compressWave(samples: number[], n = 48): number[] {
  if (!samples.length) return Array(n).fill(6);
  // تطبيع إلى ذروة التسجيل حتى يظهر شكل الصوت مهما كان الميكروفون هادئاً (الصمت التام يبقى مسطحاً)
  const peak = Math.max(...samples);
  const k = peak > 0.015 ? 1 / peak : 1;
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = Math.floor((i * samples.length) / n), b = Math.max(a + 1, Math.floor(((i + 1) * samples.length) / n));
    const seg = samples.slice(a, b);
    out.push(Math.round(Math.min(100, Math.max(4, (Math.max(...seg) || 0) * k * 100))));
  }
  return out;
}

function Wave({ data, progress, onSeek, label }: { data: number[]; progress: number; onSeek?: (f: number) => void; label?: string }) {
  return (
    <div className="vwave" role={onSeek ? "slider" : undefined} aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress * 100)} tabIndex={onSeek ? 0 : -1}
      onClick={onSeek ? (e) => { const r = e.currentTarget.getBoundingClientRect(); const x = (e.clientX - r.left) / r.width; onSeek(document.dir === "rtl" || getComputedStyle(e.currentTarget).direction === "rtl" ? 1 - x : x); } : undefined}
      onKeyDown={onSeek ? (e) => { if (e.key === "ArrowRight" || e.key === "ArrowLeft") { e.preventDefault(); onSeek(Math.min(1, Math.max(0, progress + ((e.key === "ArrowRight") !== (getComputedStyle(e.currentTarget).direction === "rtl") ? 0.05 : -0.05)))); } } : undefined}>
      {data.map((v, i) => <span key={i} className={i / data.length < progress ? "on" : ""} style={{ height: `${Math.max(8, v)}%` }} />)}
    </div>
  );
}

const SPEEDS = [1, 1.5, 2] as const;
const posKey = (id: string) => `whsto.vpos.${id}`;

/** مشغّل الرسالة الصوتية: تشغيل/إيقاف، موجة قابلة للتقديم، سرعة 1x/1.5x/2x، ويتذكر موضع التوقف */
export function VoicePlayer({ id, src, waveform, durationMs }: { id: string; src: string; waveform?: number[]; durationMs?: number }) {
  const { t } = useI18n();
  const a = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [pos, setPos] = useState(() => Number(localStorage.getItem(posKey(id)) ?? 0) || 0);
  const [dur, setDur] = useState((durationMs ?? 0) / 1000);
  const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>(() => (Number(localStorage.getItem("whsto.vspeed")) as 1) || 1);
  useEffect(() => () => { a.current?.pause(); }, []);
  const el = () => {
    if (a.current) return a.current;
    const x = new Audio(src);
    x.preload = "metadata";
    x.playbackRate = speed;
    x.ontimeupdate = () => { setPos(x.currentTime); if (x.currentTime > 1) localStorage.setItem(posKey(id), String(x.currentTime)); };
    x.onloadedmetadata = () => { if (Number.isFinite(x.duration)) setDur(x.duration); };
    x.onended = () => { setPlaying(false); setPos(0); localStorage.removeItem(posKey(id)); };
    x.onpause = () => setPlaying(false);
    x.onplay = () => setPlaying(true);
    a.current = x;
    return x;
  };
  const toggle = () => {
    const x = el();
    if (!x.paused) { x.pause(); return; }
    // إيقاف أي رسالة صوتية أخرى تعمل الآن
    window.dispatchEvent(new CustomEvent("whsto:voice-play", { detail: id }));
    if (pos > 0 && Math.abs(x.currentTime - pos) > 0.3 && (!dur || pos < dur - 0.3)) x.currentTime = pos;
    x.play().catch(() => setPlaying(false));
  };
  useEffect(() => {
    const h = (e: Event) => { if ((e as CustomEvent).detail !== id) a.current?.pause(); };
    window.addEventListener("whsto:voice-play", h);
    return () => window.removeEventListener("whsto:voice-play", h);
  }, [id]);
  const seek = (f: number) => { const x = el(); const d = dur || x.duration || 0; if (!d) return; x.currentTime = f * d; setPos(f * d); };
  const cycle = () => { const n = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length]; setSpeed(n); localStorage.setItem("whsto.vspeed", String(n)); if (a.current) a.current.playbackRate = n; };
  const progress = dur ? Math.min(1, pos / dur) : 0;
  return (
    <div className="voice" data-testid="voice-msg">
      <button type="button" className="voice-play" onClick={toggle} aria-label={playing ? t("chat.pause") : t("chat.play")} data-testid="voice-play"><Icon name={playing ? "pause" : "play"} size={18} fill /></button>
      <Wave data={waveform?.length ? waveform : Array(40).fill(30)} progress={progress} onSeek={seek} label={t("chat.voice")} />
      <span className="voice-side">
        <span className="xs" data-testid="voice-time">{fmtDur((playing || pos > 0 ? pos : dur) * 1000)}</span>
        <button type="button" className="voice-speed" onClick={cycle} aria-label={t("chat.speed")} data-testid="voice-speed">{speed}x</button>
      </span>
    </div>
  );
}

type Rec = { mr: MediaRecorder; stream: MediaStream; ctx: AudioContext; chunks: Blob[]; samples: number[]; started: number; timer: number; mime: string };
export type VoiceResult = { file: File; waveform: number[]; durationMs: number };

function pickMime() {
  for (const m of ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"]) if (typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported?.(m)) return m;
  return "";
}

/**
 * زر الميكروفون: اضغط مطولاً للتسجيل، اسحب جانباً للإلغاء، اسحب للأعلى للقفل.
 * الإفلات يرسل مباشرة؛ في وضع القفل (أو بنقرة قصيرة) يظهر شريط تسجيل ثم معاينة قبل الإرسال.
 */
export function VoiceRecorder({ onSend, onError, disabled }: { onSend: (r: VoiceResult) => Promise<void> | void; onError: (msg: string) => void; disabled?: boolean }) {
  const { t } = useI18n();
  const rec = useRef<Rec | null>(null);
  const [mode, setMode] = useState<"idle" | "hold" | "locked" | "preview">("idle");
  const [elapsed, setElapsed] = useState(0);
  const [level, setLevel] = useState<number[]>([]);
  const [drag, setDrag] = useState({ x: 0, y: 0 });
  const [preview, setPreview] = useState<(VoiceResult & { url: string }) | null>(null);
  const origin = useRef({ x: 0, y: 0, at: 0, id: 0 });
  const modeRef = useRef(mode);
  modeRef.current = mode;

  const cleanup = () => {
    const r = rec.current; rec.current = null;
    if (!r) return;
    clearInterval(r.timer);
    r.stream.getTracks().forEach((x) => x.stop());
    r.ctx.close().catch(() => {});
  };
  useEffect(() => () => { if (rec.current && rec.current.mr.state !== "inactive") rec.current.mr.stop(); cleanup(); if (preview) URL.revokeObjectURL(preview.url); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const start = async () => {
    if (rec.current) return;
    let stream: MediaStream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); }
    catch { onError(t("chat.micDenied")); setMode("idle"); return; }
    if (modeRef.current === "idle") { stream.getTracks().forEach((x) => x.stop()); return; } // أُفلت الزر قبل منح الإذن
    const mime = pickMime();
    const mr = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    const ctx = new AudioContext();
    if (ctx.state === "suspended") await ctx.resume().catch(() => {});
    const an = ctx.createAnalyser(); an.fftSize = 512;
    ctx.createMediaStreamSource(stream).connect(an);
    const buf = new Uint8Array(an.fftSize);
    const r: Rec = { mr, stream, ctx, chunks: [], samples: [], started: Date.now(), timer: 0, mime: mr.mimeType || mime };
    mr.ondataavailable = (e) => { if (e.data.size) r.chunks.push(e.data); };
    r.timer = window.setInterval(() => {
      an.getByteTimeDomainData(buf);
      let sum = 0; for (const v of buf) { const d = (v - 128) / 128; sum += d * d; }
      const rms = Math.min(1, Math.sqrt(sum / buf.length) * 3.2);
      r.samples.push(rms);
      setLevel((l) => [...l.slice(-39), rms]);
      setElapsed(Date.now() - r.started);
      if (Date.now() - r.started > 10 * 60_000) void finish(modeRef.current === "hold"); // حد أقصى 10 دقائق
    }, 100);
    mr.start(250);
    rec.current = r;
  };

  /** ينهي التسجيل ويعيد الملف؛ null إن أُلغي أو كان قصيراً جداً */
  const stop = (keep: boolean) => new Promise<VoiceResult | null>((res) => {
    const r = rec.current;
    if (!r) { res(null); return; }
    const durationMs = Date.now() - r.started;
    r.mr.onstop = () => {
      cleanup();
      if (!keep) { res(null); return; }
      if (durationMs < 700) { onError(t("chat.tooShort")); res(null); return; }
      const type = (r.mime || "audio/webm").split(";")[0];
      const ext = type.includes("mp4") ? "m4a" : type.includes("ogg") ? "ogg" : "webm";
      res({ file: new File(r.chunks, `voice-${Date.now()}.${ext}`, { type }), waveform: compressWave(r.samples), durationMs });
    };
    if (r.mr.state !== "inactive") r.mr.stop(); else r.mr.onstop?.(new Event("stop"));
  });
  const finish = async (send: boolean) => {
    const out = await stop(true);
    setLevel([]); setElapsed(0); setDrag({ x: 0, y: 0 });
    if (!out) { setMode("idle"); return; }
    if (send) { setMode("idle"); await onSend(out); return; }
    setPreview({ ...out, url: URL.createObjectURL(out.file) }); setMode("preview");
  };
  const cancel = async () => { await stop(false); setMode("idle"); setLevel([]); setElapsed(0); setDrag({ x: 0, y: 0 }); };

  const down = (e: RPointerEvent<HTMLButtonElement>) => {
    if (disabled || mode !== "idle" || e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    origin.current = { x: e.clientX, y: e.clientY, at: Date.now(), id: e.pointerId };
    setMode("hold"); void start();
  };
  const move = (e: RPointerEvent<HTMLButtonElement>) => {
    if (modeRef.current !== "hold" || e.pointerId !== origin.current.id) return;
    const rtl = getComputedStyle(e.currentTarget).direction === "rtl";
    const dx = (e.clientX - origin.current.x) * (rtl ? 1 : -1); // نحو بداية السطر = إلغاء
    const dy = origin.current.y - e.clientY;
    setDrag({ x: Math.max(0, dx), y: Math.max(0, dy) });
    if (dx > 110) void cancel();
    else if (dy > 80) { setMode("locked"); setDrag({ x: 0, y: 0 }); }
  };
  const up = (e: RPointerEvent<HTMLButtonElement>) => {
    if (e.pointerId !== origin.current.id || modeRef.current !== "hold") return;
    // نقرة قصيرة: تسجيل مقفل (مناسب للوحة المفاتيح والفأرة)
    if (Date.now() - origin.current.at < 300) { setMode("locked"); return; }
    void finish(true);
  };

  if (mode === "preview" && preview) {
    return (
      <div className="voice-bar" data-testid="voice-preview">
        <button type="button" className="icon-btn" onClick={() => { URL.revokeObjectURL(preview.url); setPreview(null); setMode("idle"); }} aria-label={t("chat.cancelRec")} data-testid="voice-discard"><Icon name="trash" /></button>
        <VoicePlayer id={`preview-${preview.durationMs}`} src={preview.url} waveform={preview.waveform} durationMs={preview.durationMs} />
        <button type="button" className="btn btn-primary" style={{ width: 44, padding: 0 }} aria-label={t("chat.sendVoice")} data-testid="voice-send"
          onClick={async () => { const p = preview; setPreview(null); setMode("idle"); URL.revokeObjectURL(p.url); await onSend(p); }}><Icon name="send" size={18} /></button>
      </div>
    );
  }
  const recording = mode === "hold" || mode === "locked";
  return (
    <>
      {recording && (
        <div className={`voice-bar recording ${mode}`} role="status" aria-live="polite" data-testid="voice-recording">
          <span className="rec-dot" aria-hidden="true" />
          <span className="tabular" data-testid="voice-elapsed">{fmtDur(elapsed)}</span>
          <div className="vwave live" aria-hidden="true">{Array.from({ length: 40 }, (_, i) => level[i - (40 - level.length)] ?? 0).map((v, i) => <span key={i} style={{ height: `${Math.max(8, v * 100)}%` }} />)}</div>
          {mode === "hold" ? (
            <span className="xs muted voice-hint" style={{ transform: `translateX(calc(${drag.x}px * var(--dir-sign, 1) * -1))`, opacity: Math.max(0.3, 1 - drag.x / 120) }}>‹ {t("chat.slideCancel")} · ↑ {t("chat.lockHint")}</span>
          ) : (
            <>
              <button type="button" className="icon-btn" onClick={() => void cancel()} aria-label={t("chat.cancelRec")} data-testid="voice-cancel"><Icon name="trash" /></button>
              <button type="button" className="btn btn-sm" onClick={() => void finish(false)} data-testid="voice-stop"><Icon name="pause" size={14} /> {t("chat.stopRec")}</button>
              <button type="button" className="btn btn-primary" style={{ width: 44, padding: 0 }} onClick={() => void finish(true)} aria-label={t("chat.sendVoice")} data-testid="voice-send-now"><Icon name="send" size={18} /></button>
            </>
          )}
        </div>
      )}
      {mode !== "locked" && (
        <button type="button" className={`icon-btn mic-btn ${mode === "hold" ? "active" : ""}`} disabled={disabled} aria-label={`${t("chat.recordVoice")} — ${t("chat.hold")}`} title={t("chat.hold")} data-testid="voice-mic"
          style={mode === "hold" ? { transform: `translateY(${-Math.min(drag.y, 80)}px)` } : undefined}
          onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => void cancel()} onContextMenu={(e) => e.preventDefault()}
          onKeyDown={(e) => { if ((e.key === "Enter" || e.key === " ") && mode === "idle") { e.preventDefault(); setMode("locked"); modeRef.current = "locked"; void start(); } }}>
          <Icon name="mic" />
          {mode === "hold" && <span className="lock-hint" aria-hidden="true"><Icon name="lock" size={14} /></span>}
        </button>
      )}
    </>
  );
}
