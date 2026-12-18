import { useEffect, useRef, useState } from "react";
import { useI18n } from "../../lib/i18n";
import { Icon } from "../Icon";

const MAX_REC_SEC = 60;

/** التقاط صورة أو تسجيل فيديو من كاميرا المتصفح (الحد 60 ثانية مثل القصة) */
export function CameraCapture({ onFile, onClose }: { onFile: (f: File) => void; onClose: () => void }) {
  const { t } = useI18n();
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const rec = useRef<MediaRecorder | null>(null);
  const [facing, setFacing] = useState<"user" | "environment">("user");
  const [err, setErr] = useState<string | null>(null);
  const [recSec, setRecSec] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    const startCam = async () => {
      stream.current?.getTracks().forEach((x) => x.stop());
      try {
        let s: MediaStream;
        try { s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: facing, width: { ideal: 1080 }, height: { ideal: 1920 } }, audio: true }); }
        catch { s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: facing }, audio: false }); }
        if (cancelled) { s.getTracks().forEach((x) => x.stop()); return; }
        stream.current = s;
        if (video.current) { video.current.srcObject = s; await video.current.play().catch(() => {}); }
        setErr(null);
      } catch { setErr(t("stories.cameraDenied")); }
    };
    void startCam();
    return () => { cancelled = true; stream.current?.getTracks().forEach((x) => x.stop()); };
  }, [facing, t]);

  useEffect(() => {
    if (recSec === null) return;
    if (recSec >= MAX_REC_SEC) { rec.current?.stop(); return; }
    const h = setTimeout(() => setRecSec((s) => (s === null ? null : s + 1)), 1000);
    return () => clearTimeout(h);
  }, [recSec]);

  const snap = () => {
    const v = video.current;
    if (!v || !v.videoWidth) return;
    const c = document.createElement("canvas");
    c.width = v.videoWidth; c.height = v.videoHeight;
    const ctx = c.getContext("2d")!;
    if (facing === "user") { ctx.translate(c.width, 0); ctx.scale(-1, 1); }
    ctx.drawImage(v, 0, 0);
    c.toBlob((b) => { if (b) { onFile(new File([b], `story-${Date.now()}.jpg`, { type: "image/jpeg" })); onClose(); } }, "image/jpeg", 0.92);
  };
  const record = () => {
    if (rec.current && rec.current.state === "recording") { rec.current.stop(); return; }
    if (!stream.current || typeof MediaRecorder === "undefined") return;
    const type = ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm", "video/mp4"].find((x) => MediaRecorder.isTypeSupported(x)) ?? "";
    const r = new MediaRecorder(stream.current, type ? { mimeType: type } : undefined);
    const chunks: Blob[] = [];
    r.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    r.onstop = () => {
      setRecSec(null);
      const mime = r.mimeType || "video/webm";
      const blob = new Blob(chunks, { type: mime });
      if (blob.size) { onFile(new File([blob], `story-${Date.now()}.${mime.includes("mp4") ? "mp4" : "webm"}`, { type: mime.split(";")[0] })); onClose(); }
    };
    rec.current = r;
    r.start(250);
    setRecSec(0);
  };
  const recording = recSec !== null;
  return (
    <div className="story-viewer" role="dialog" aria-modal="true" aria-label={t("stories.camera")} data-testid="camera">
      <div className="story-frame camera-frame">
        <video ref={video} playsInline muted style={{ transform: facing === "user" ? "scaleX(-1)" : undefined }} />
        {err && <div className="state" style={{ position: "absolute", inset: 0, color: "#fff" }}>{err}</div>}
        <div className="story-head" style={{ position: "absolute", top: 12, insetInline: 12 }}>
          <span className="grow bold">{recording ? `● ${recSec}s / ${MAX_REC_SEC}s` : t("stories.camera")}</span>
          <button className="icon-btn" onClick={onClose} aria-label={t("common.close")}><Icon name="x" /></button>
        </div>
        <div className="camera-controls">
          <button className="icon-btn story-glass" onClick={() => setFacing((f) => (f === "user" ? "environment" : "user"))} disabled={recording} aria-label={t("stories.flip")}><Icon name="refresh" /></button>
          <button className="camera-shutter" onClick={snap} disabled={recording || !!err} aria-label={t("stories.camera")} data-testid="camera-snap" />
          <button className={`icon-btn story-glass${recording ? " rec" : ""}`} onClick={record} disabled={!!err} aria-label={t("stories.record")} aria-pressed={recording}><Icon name={recording ? "pause" : "video"} /></button>
        </div>
      </div>
    </div>
  );
}
