import { useCallback, useEffect, useRef, useState } from "react";
import { Room, RoomEvent, Track, type LocalVideoTrack, type Participant, type VideoTrack } from "livekit-client";

export type RtcState = "idle" | "connecting" | "connected" | "reconnecting" | "error";
export type RtcPeer = { identity: string; name: string; isLocal: boolean; micOn: boolean; speaking: boolean; camera?: VideoTrack; screen?: VideoTrack };
type Opts = { mic?: boolean; camera?: boolean; onDisconnected?: () => void };

/**
 * اتصال LiveKit للمكالمات والبث في المتصفح (نفس واجهة useRtc في تطبيق الجوال):
 * المشاركون ومساراتهم، من يتحدث، صلاحية النشر كما يحددها الخادم لحظياً، والتحكم بالميكروفون والكاميرا والشاشة.
 * أصوات الآخرين تُشغَّل في عنصر مخفي (audioBox)؛ إن منعها المتصفح يُطلب نقرة لتشغيلها (audioBlocked).
 */
export function useRtc(rtc: { url: string; token: string } | null, opts: Opts = {}) {
  const room = useRef<Room | null>(null);
  const audioBox = useRef<HTMLDivElement | null>(null);
  const onDisc = useRef(opts.onDisconnected);
  useEffect(() => { onDisc.current = opts.onDisconnected; });
  const [state, setState] = useState<RtcState>("idle");
  const [peers, setPeers] = useState<RtcPeer[]>([]);
  const [canPublish, setCanPublish] = useState(false);
  const [micOn, setMicOn] = useState(false);
  const [camOn, setCamOn] = useState(false);
  const [screenOn, setScreenOn] = useState(false);
  const [audioBlocked, setAudioBlocked] = useState(false);
  // يزداد عند "إعادة المحاولة" فيُعاد إنشاء الاتصال بنفس الرمز
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!rtc) return;
    let cancelled = false;
    // LiveKit يُطلق Disconnected أيضاً حين تفشل محاولة الاتصال الأولى؛ لا نعدّه إنهاءً من الخادم إلا بعد اتصال فعلي
    let wasConnected = false;
    const r = new Room({ adaptiveStream: true, dynacast: true });
    room.current = r;
    const refresh = () => {
      const all: Participant[] = [r.localParticipant, ...r.remoteParticipants.values()];
      const speaking = new Set(r.activeSpeakers.map((p) => p.identity));
      setPeers(all.map((p) => {
        const mic = p.getTrackPublication(Track.Source.Microphone);
        const cam = p.getTrackPublication(Track.Source.Camera);
        const scr = p.getTrackPublication(Track.Source.ScreenShare);
        return {
          identity: p.identity, name: p.name || p.identity, isLocal: p === r.localParticipant,
          micOn: !!mic && !mic.isMuted && !!mic.track, speaking: speaking.has(p.identity),
          camera: cam && !cam.isMuted ? cam.videoTrack ?? undefined : undefined,
          screen: scr && !scr.isMuted ? scr.videoTrack ?? undefined : undefined,
        };
      }));
      setMicOn(r.localParticipant.isMicrophoneEnabled);
      setCamOn(r.localParticipant.isCameraEnabled);
      setScreenOn(r.localParticipant.isScreenShareEnabled);
    };
    r.on(RoomEvent.TrackSubscribed, (track) => {
      if (track.kind === Track.Kind.Audio) { const el = track.attach(); audioBox.current?.appendChild(el); }
      refresh();
    })
      .on(RoomEvent.TrackUnsubscribed, (track) => { if (track.kind === Track.Kind.Audio) track.detach().forEach((e) => e.remove()); refresh(); })
      .on(RoomEvent.TrackMuted, refresh).on(RoomEvent.TrackUnmuted, refresh)
      .on(RoomEvent.LocalTrackPublished, refresh).on(RoomEvent.LocalTrackUnpublished, refresh)
      .on(RoomEvent.ParticipantConnected, refresh).on(RoomEvent.ParticipantDisconnected, refresh)
      .on(RoomEvent.ActiveSpeakersChanged, refresh)
      .on(RoomEvent.ParticipantPermissionsChanged, (_prev, p) => {
        if (p.identity !== r.localParticipant.identity) return;
        setCanPublish(!!r.localParticipant.permissions?.canPublish);
        refresh();
      })
      .on(RoomEvent.AudioPlaybackStatusChanged, () => setAudioBlocked(!r.canPlaybackAudio))
      .on(RoomEvent.Reconnecting, () => setState("reconnecting"))
      .on(RoomEvent.Reconnected, () => { setState("connected"); refresh(); })
      .on(RoomEvent.Disconnected, () => { if (cancelled) return; setState("idle"); if (wasConnected) onDisc.current?.(); });
    setState("connecting");
    r.connect(rtc.url, rtc.token).then(async () => {
      if (cancelled) return;
      wasConnected = true;
      setState("connected");
      setAudioBlocked(!r.canPlaybackAudio);
      const can = !!r.localParticipant.permissions?.canPublish;
      setCanPublish(can);
      if (can && opts.mic) await r.localParticipant.setMicrophoneEnabled(true).catch(() => {});
      if (can && opts.camera) await r.localParticipant.setCameraEnabled(true).catch(() => {});
      refresh();
    }, () => { if (!cancelled) setState("error"); });
    return () => {
      cancelled = true;
      r.disconnect();
      room.current = null;
      setPeers([]); setMicOn(false); setCamOn(false); setScreenOn(false);
    };
  }, [rtc?.url, rtc?.token, attempt]); // eslint-disable-line react-hooks/exhaustive-deps

  /** كل مفتاح يعيد false عند رفض الإذن أو عدم توفر الجهاز */
  const toggle = useCallback(async (fn: (r: Room) => Promise<unknown>) => {
    const r = room.current; if (!r) return false;
    try { await fn(r); return true; } catch { return false; } finally {
      setMicOn(r.localParticipant.isMicrophoneEnabled); setCamOn(r.localParticipant.isCameraEnabled); setScreenOn(r.localParticipant.isScreenShareEnabled);
    }
  }, []);
  const setMic = useCallback((on: boolean) => toggle((r) => r.localParticipant.setMicrophoneEnabled(on)), [toggle]);
  const setCamera = useCallback((on: boolean) => toggle((r) => r.localParticipant.setCameraEnabled(on)), [toggle]);
  const setScreen = useCallback((on: boolean) => toggle((r) => r.localParticipant.setScreenShareEnabled(on, { audio: true })), [toggle]);
  const flipCamera = useCallback(async () => {
    const r = room.current;
    const track = r?.localParticipant.getTrackPublication(Track.Source.Camera)?.track as LocalVideoTrack | undefined;
    if (!r || !track) return;
    const devices = await Room.getLocalDevices("videoinput").catch(() => []);
    if (devices.length < 2) return;
    const current = track.mediaStreamTrack.getSettings().deviceId;
    const next = devices[(devices.findIndex((d) => d.deviceId === current) + 1) % devices.length];
    await r.switchActiveDevice("videoinput", next.deviceId).catch(() => {});
  }, []);
  const unlockAudio = useCallback(() => { room.current?.startAudio().then(() => setAudioBlocked(false), () => {}); }, []);
  const disconnect = useCallback(() => { room.current?.disconnect(); }, []);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { state, peers, canPublish, micOn, camOn, screenOn, audioBlocked, audioBox, setMic, setCamera, setScreen, flipCamera, unlockAudio, disconnect, retry };
}

/** يعرض مسار فيديو (كاميرا أو شاشة) في عنصر video يديره React */
export function VideoTile({ track, mirror, fit = "cover" }: { track: VideoTrack; mirror?: boolean; fit?: "cover" | "contain" }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    track.attach(el);
    return () => { track.detach(el); };
  }, [track]);
  return <video ref={ref} autoPlay playsInline muted style={{ width: "100%", height: "100%", objectFit: fit, transform: mirror ? "scaleX(-1)" : undefined, background: "#000", display: "block" }} />;
}

/** هل يدعم المتصفح مشاركة الشاشة؟ (غير متاحة في متصفحات الجوال) */
export const canShareScreen = () => typeof navigator !== "undefined" && !!navigator.mediaDevices && "getDisplayMedia" in navigator.mediaDevices;
