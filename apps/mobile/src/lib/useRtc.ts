import { useCallback, useEffect, useRef, useState } from "react";
import { Room, RoomEvent, Track, type LocalVideoTrack, type Participant, type VideoTrack } from "livekit-client";
import { attachAudio, ensureRtc, startAudio, stopAudio } from "./rtc";

export type RtcState = "idle" | "connecting" | "connected" | "reconnecting" | "error";
export type RtcPeer = { identity: string; name: string; isLocal: boolean; micOn: boolean; speaking: boolean; camera?: VideoTrack; screen?: VideoTrack };

/**
 * اتصال LiveKit موحّد لشاشات الغرف والبث والمكالمات (Android وiOS عبر WebRTC الأصلي، والمتصفح في المعاينة).
 * الخادم يحدد صلاحية النشر في الرمز ويغيّرها لحظياً؛ canPublish يتبعها هنا.
 */
export function useRtc(rtc: { url: string; token: string } | null, opts: { mic?: boolean; camera?: boolean; speaker?: boolean } = {}) {
  const room = useRef<Room | null>(null);
  const [state, setState] = useState<RtcState>("idle");
  const [peers, setPeers] = useState<RtcPeer[]>([]);
  const [canPublish, setCanPublish] = useState(false);
  const [micOn, setMicOn] = useState(false);
  const [camOn, setCamOn] = useState(false);
  const [screenOn, setScreenOn] = useState(false);
  const [facing, setFacing] = useState<"user" | "environment">("user");

  useEffect(() => {
    if (!rtc) return;
    ensureRtc();
    let cancelled = false;
    const r = new Room({ adaptiveStream: true, dynacast: true });
    room.current = r;
    const detachers = new Map<string, () => void>();
    const refresh = () => {
      const all: Participant[] = [r.localParticipant, ...r.remoteParticipants.values()];
      setPeers(all.map((p) => {
        const mic = p.getTrackPublication(Track.Source.Microphone);
        return {
          identity: p.identity, name: p.name || p.identity, isLocal: p === r.localParticipant,
          micOn: !!mic && !mic.isMuted && !!mic.track, speaking: p.isSpeaking,
          camera: p.getTrackPublication(Track.Source.Camera)?.videoTrack ?? undefined,
          screen: p.getTrackPublication(Track.Source.ScreenShare)?.videoTrack ?? undefined,
        };
      }));
      setMicOn(r.localParticipant.isMicrophoneEnabled);
      setCamOn(r.localParticipant.isCameraEnabled);
      setScreenOn(r.localParticipant.isScreenShareEnabled);
    };
    r.on(RoomEvent.TrackSubscribed, (track, pub) => {
      if (track.kind === Track.Kind.Audio) detachers.set(pub.trackSid, attachAudio(track));
      refresh();
    })
      .on(RoomEvent.TrackUnsubscribed, (_t, pub) => { detachers.get(pub.trackSid)?.(); detachers.delete(pub.trackSid); refresh(); })
      .on(RoomEvent.TrackMuted, refresh).on(RoomEvent.TrackUnmuted, refresh)
      .on(RoomEvent.LocalTrackPublished, refresh).on(RoomEvent.LocalTrackUnpublished, refresh)
      .on(RoomEvent.ParticipantConnected, refresh).on(RoomEvent.ParticipantDisconnected, refresh)
      .on(RoomEvent.ActiveSpeakersChanged, refresh)
      .on(RoomEvent.ParticipantPermissionsChanged, (_prev, p) => {
        if (p.identity !== r.localParticipant.identity) return;
        setCanPublish(!!r.localParticipant.permissions?.canPublish);
        refresh();
      })
      .on(RoomEvent.Reconnecting, () => setState("reconnecting"))
      .on(RoomEvent.Reconnected, () => { setState("connected"); refresh(); })
      .on(RoomEvent.Disconnected, () => { if (!cancelled) setState("idle"); });
    setState("connecting");
    (async () => {
      await startAudio(opts.speaker !== false);
      await r.connect(rtc.url, rtc.token);
      if (cancelled) return;
      setState("connected");
      const can = !!r.localParticipant.permissions?.canPublish;
      setCanPublish(can);
      if (can && opts.mic) await r.localParticipant.setMicrophoneEnabled(true).catch(() => {});
      if (can && opts.camera) await r.localParticipant.setCameraEnabled(true, { facingMode: "user" }).catch(() => {});
      refresh();
    })().catch(() => { if (!cancelled) setState("error"); });
    return () => {
      cancelled = true;
      detachers.forEach((d) => d());
      r.disconnect();
      room.current = null;
      stopAudio();
      setPeers([]); setMicOn(false); setCamOn(false); setScreenOn(false);
    };
  }, [rtc?.url, rtc?.token]); // eslint-disable-line react-hooks/exhaustive-deps

  /** كل مفتاح يعيد false عند رفض الإذن أو عدم توفر الجهاز */
  const setMic = useCallback(async (on: boolean) => {
    const r = room.current; if (!r) return false;
    try { await r.localParticipant.setMicrophoneEnabled(on); setMicOn(on); return true; } catch { setMicOn(false); return false; }
  }, []);
  const setCamera = useCallback(async (on: boolean) => {
    const r = room.current; if (!r) return false;
    try { await r.localParticipant.setCameraEnabled(on, { facingMode: facing }); setCamOn(on); return true; } catch { setCamOn(false); return false; }
  }, [facing]);
  const setScreen = useCallback(async (on: boolean) => {
    const r = room.current; if (!r) return false;
    try { await r.localParticipant.setScreenShareEnabled(on); setScreenOn(on); return true; } catch { setScreenOn(false); return false; }
  }, []);
  const flipCamera = useCallback(async () => {
    const track = room.current?.localParticipant.getTrackPublication(Track.Source.Camera)?.track as LocalVideoTrack | undefined;
    if (!track) return;
    const next = facing === "user" ? "environment" : "user";
    await track.restartTrack({ facingMode: next }).then(() => setFacing(next), () => {});
  }, [facing]);
  const disconnect = useCallback(() => { room.current?.disconnect(); }, []);
  return { state, peers, canPublish, micOn, camOn, screenOn, facing, setMic, setCamera, setScreen, flipCamera, disconnect };
}
