import { useCallback, useMemo, useRef } from "react";
import { useI18n } from "../lib/i18n";
import { canShareScreen, useRtc, VideoTile, type RtcPeer } from "../lib/rtc";
import { useToast, Avatar } from "./ui";
import { Icon } from "./Icon";

export type RtcPerson = { name: string; avatarUrl: string | null };
type Props = {
  url: string; token: string; video: boolean;
  /** user: ضغط زر المغادرة؛ server: انقطع الاتصال من الخادم (انتهاء المكالمة أو البث، أو إزالة المشارك) */
  onLeave: (reason: "user" | "server") => void;
  canScreenShare?: boolean; publish?: boolean; leaveLabel?: string;
  /** أسماء وصور المشاركين حسب المعرّف (identity = معرّف المستخدم) */
  people?: Record<string, RtcPerson>;
  /** في البث: لا تُعرض إلا مربعات من ينشر فعلاً (المضيف والضيوف)، لا المشاهدون */
  mode?: "call" | "live";
  onScreenChange?: (sharing: boolean) => void;
};

/** اتصال وسائط حقيقي عبر LiveKit (صوت/فيديو/مشاركة شاشة) بمربع لكل مشارك */
export default function RtcRoom({ url, token, video, onLeave, canScreenShare = true, publish = true, leaveLabel, people = {}, mode = "call", onScreenChange }: Props) {
  const { t } = useI18n();
  const toast = useToast();
  const rtc = useMemo(() => ({ url, token }), [url, token]);
  // يُستدعى مرة واحدة سواء غادر المستخدم بنفسه أو قطع الخادم الاتصال (انتهاء المكالمة أو البث)
  const left = useRef(false);
  const leaveOnce = useCallback((reason: "user" | "server") => { if (left.current) return; left.current = true; onLeave(reason); }, [onLeave]);
  const s = useRtc(rtc, { mic: publish, camera: video && publish, onDisconnected: () => leaveOnce("server") });
  const person = (p: RtcPeer): RtcPerson => people[p.identity] ?? { name: p.isLocal ? t("rtc.you") : p.name, avatarUrl: null };
  const visible = mode === "live" ? s.peers.filter((p) => p.camera || p.screen || p.micOn || (p.isLocal && s.canPublish)) : s.peers;
  const screens = visible.filter((p) => p.screen);
  const remoteCount = s.peers.filter((p) => !p.isLocal).length;
  const toggle = async (kind: "mic" | "cam" | "screen") => {
    if (kind === "mic" && !(await s.setMic(!s.micOn))) toast(t("rtc.micDenied"));
    if (kind === "cam" && !(await s.setCamera(!s.camOn))) toast(t("rtc.camDenied"));
    if (kind === "screen") {
      const next = !s.screenOn;
      if (await s.setScreen(next)) onScreenChange?.(next); else toast(t("rtc.screenDenied"));
    }
  };
  const status = s.state === "connected" ? t("rtc.connected") : s.state === "reconnecting" ? t("rtc.reconnecting") : s.state === "error" ? t("rtc.failed") : t("rtc.connecting");
  return (
    <div className="card rtc-room" style={{ background: "var(--surface-2)" }}>
      <div className="row between" style={{ marginBottom: 12 }}>
        <span className={`badge ${s.state === "connected" ? "badge-success" : s.state === "error" ? "badge-danger" : ""}`} role="status">● {status}{s.state === "connected" && mode === "call" ? ` · ${remoteCount + 1}` : ""}</span>
        {s.audioBlocked && <button className="btn btn-primary btn-sm" onClick={s.unlockAudio}><Icon name="volume" size={16} /> {t("rtc.unmuteAudio")}</button>}
        {s.state === "error" && <button className="btn btn-ghost btn-sm" onClick={s.retry}><Icon name="refresh" size={16} /> {t("common.retry")}</button>}
      </div>
      <div ref={s.audioBox} hidden />
      {screens.map((p) => (
        <div key={`${p.identity}-screen`} className="rtc-tile rtc-screen">
          <VideoTile track={p.screen!} fit="contain" />
          <span className="rtc-label"><Icon name="screen" size={14} /> {t("calls.sharing", { name: person(p).name })}</span>
        </div>
      ))}
      <div className="rtc-grid">
        {visible.map((p) => (
          <div key={p.identity} className={`rtc-tile ${p.speaking && p.micOn ? "speaking" : ""}`}>
            {p.camera ? <VideoTile track={p.camera} mirror={p.isLocal} /> : (
              <div className="rtc-avatar"><Avatar src={person(p).avatarUrl} name={person(p).name} size={72} /></div>
            )}
            <span className="rtc-label">{!p.micOn && <Icon name="mic-off" size={14} />} {p.isLocal ? t("rtc.you") : person(p).name}</span>
          </div>
        ))}
      </div>
      <div className="row" style={{ justifyContent: "center", marginTop: 12, flexWrap: "wrap" }}>
        {publish && s.canPublish && <>
          <button className={`icon-btn ${s.micOn ? "active" : ""}`} onClick={() => toggle("mic")} aria-pressed={s.micOn} aria-label={t("rtc.mic")} title={t("rtc.mic")} disabled={s.state !== "connected"}><Icon name={s.micOn ? "mic" : "mic-off"} /></button>
          <button className={`icon-btn ${s.camOn ? "active" : ""}`} onClick={() => toggle("cam")} aria-pressed={s.camOn} aria-label={t("rtc.camera")} title={t("rtc.camera")} disabled={s.state !== "connected"}><Icon name="video" /></button>
          {s.camOn && <button className="icon-btn" onClick={s.flipCamera} aria-label={t("rtc.flip")} title={t("rtc.flip")}><Icon name="refresh" /></button>}
          {canScreenShare && canShareScreen() && <button className={`icon-btn ${s.screenOn ? "active" : ""}`} onClick={() => toggle("screen")} aria-pressed={s.screenOn} aria-label={s.screenOn ? t("rtc.stopScreen") : t("rtc.screen")} title={s.screenOn ? t("rtc.stopScreen") : t("rtc.screen")} disabled={s.state !== "connected"}><Icon name="screen" /></button>}
        </>}
        <button className="btn btn-danger btn-sm" onClick={() => { leaveOnce("user"); s.disconnect(); }}><Icon name="phone-off" size={16} /> {leaveLabel ?? t("communities.leaveVoice")}</button>
      </div>
    </div>
  );
}
