import { useEffect, useRef, useState } from "react";
import { Room, RoomEvent, Track, type RemoteTrack } from "livekit-client";
import { useI18n } from "../lib/i18n";
import { Icon } from "./Icon";

/** اتصال وسائط حقيقي عبر LiveKit (صوت/فيديو/مشاركة شاشة) */
export default function RtcRoom({ url, token, video, onLeave, canScreenShare = true, publish = true, leaveLabel }: { url: string; token: string; video: boolean; onLeave: () => void; canScreenShare?: boolean; publish?: boolean; leaveLabel?: string }) {
  const { t } = useI18n();
  const room = useRef<Room | null>(null);
  const grid = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<"connecting" | "connected" | "error">("connecting");
  const [mic, setMic] = useState(publish);
  const [cam, setCam] = useState(video && publish);
  const [screen, setScreen] = useState(false);
  const [count, setCount] = useState(1);
  useEffect(() => {
    const r = new Room({ adaptiveStream: true, dynacast: true });
    room.current = r;
    const attach = (track: RemoteTrack) => { const el = track.attach(); el.style.width = "100%"; el.style.borderRadius = "12px"; el.style.background = "#000"; grid.current?.appendChild(el); };
    r.on(RoomEvent.TrackSubscribed, (track) => attach(track));
    r.on(RoomEvent.TrackUnsubscribed, (track) => track.detach().forEach((e) => e.remove()));
    r.on(RoomEvent.ParticipantConnected, () => setCount(r.remoteParticipants.size + 1));
    r.on(RoomEvent.ParticipantDisconnected, () => setCount(r.remoteParticipants.size + 1));
    r.on(RoomEvent.Disconnected, () => onLeave());
    r.connect(url, token).then(async () => {
      setState("connected"); setCount(r.remoteParticipants.size + 1);
      if (!publish) return;
      await r.localParticipant.setMicrophoneEnabled(true).catch(() => setMic(false));
      if (video) {
        await r.localParticipant.setCameraEnabled(true).catch(() => setCam(false));
        const local = r.localParticipant.getTrackPublication(Track.Source.Camera)?.videoTrack;
        if (local) { const el = local.attach(); el.style.width = "100%"; el.style.borderRadius = "12px"; el.muted = true; grid.current?.prepend(el); }
      }
    }, () => setState("error"));
    return () => { r.disconnect(); };
  }, [url, token]); // eslint-disable-line react-hooks/exhaustive-deps
  const toggle = async (kind: "mic" | "cam" | "screen") => {
    const lp = room.current?.localParticipant;
    if (!lp) return;
    if (kind === "mic") { await lp.setMicrophoneEnabled(!mic); setMic(!mic); }
    if (kind === "cam") { await lp.setCameraEnabled(!cam); setCam(!cam); }
    if (kind === "screen") { try { await lp.setScreenShareEnabled(!screen); setScreen(!screen); } catch { /* رفض المستخدم */ } }
  };
  return (
    <div className="card" style={{ background: "var(--surface-2)" }}>
      <div className="row between" style={{ marginBottom: 12 }}>
        <span className="badge badge-success">{state === "connected" ? `● ${count}` : state === "error" ? t("common.error") : t("common.loading")}</span>
      </div>
      <div ref={grid} className="grid-2" style={{ marginBottom: 12 }} />
      <div className="row" style={{ justifyContent: "center" }}>
        {publish && <>
        <button className={`icon-btn ${mic ? "active" : ""}`} onClick={() => toggle("mic")} aria-pressed={mic} aria-label={t("communities.mute")}><Icon name="mic" /></button>
        <button className={`icon-btn ${cam ? "active" : ""}`} onClick={() => toggle("cam")} aria-pressed={cam} aria-label="camera"><Icon name="video" /></button>
        {canScreenShare && <button className={`icon-btn ${screen ? "active" : ""}`} onClick={() => toggle("screen")} aria-pressed={screen} aria-label={t("communities.shareScreen")}><Icon name="screen" /></button>}
        </>}
        <button className="btn btn-danger btn-sm" onClick={() => { room.current?.disconnect(); onLeave(); }}>{leaveLabel ?? t("communities.leaveVoice")}</button>
      </div>
    </div>
  );
}
