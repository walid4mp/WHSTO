import { useCallback, useEffect, useRef, useState } from "react";
import { Room, RoomEvent, Track, type Participant } from "livekit-client";

export type VoiceState = "idle" | "connecting" | "connected" | "reconnecting" | "error";

/**
 * اتصال صوتي حقيقي بغرفة LiveKit: تشغيل أصوات الآخرين، ومن يتحدث الآن، وحالة ميكروفون كل مشارك،
 * وصلاحية النشر كما يحددها الخادم (تتغير لحظياً عند الصعود إلى المنصة أو الكتم من المشرف).
 */
export function useVoiceRoom(rtc: { url: string; token: string } | null) {
  const room = useRef<Room | null>(null);
  const audioBox = useRef<HTMLDivElement | null>(null);
  const [state, setState] = useState<VoiceState>("idle");
  const [speaking, setSpeaking] = useState<Set<string>>(new Set());
  const [liveMics, setLiveMics] = useState<Set<string>>(new Set());
  const [canPublish, setCanPublish] = useState(false);
  const [micOn, setMicOn] = useState(false);
  const [audioBlocked, setAudioBlocked] = useState(false);

  useEffect(() => {
    if (!rtc) return;
    const r = new Room({ adaptiveStream: true, dynacast: true });
    room.current = r;
    setState("connecting");
    const refresh = () => {
      const on = new Set<string>();
      const all: Participant[] = [r.localParticipant, ...r.remoteParticipants.values()];
      for (const p of all) { const pub = p.getTrackPublication(Track.Source.Microphone); if (pub && !pub.isMuted && pub.track) on.add(p.identity); }
      setLiveMics(on);
      setMicOn(!!r.localParticipant.isMicrophoneEnabled);
    };
    r.on(RoomEvent.TrackSubscribed, (track) => {
      if (track.kind === Track.Kind.Audio) { const el = track.attach(); audioBox.current?.appendChild(el); }
      refresh();
    })
      .on(RoomEvent.TrackUnsubscribed, (track) => { track.detach().forEach((e) => e.remove()); refresh(); })
      .on(RoomEvent.TrackMuted, refresh).on(RoomEvent.TrackUnmuted, refresh)
      .on(RoomEvent.LocalTrackPublished, refresh).on(RoomEvent.LocalTrackUnpublished, refresh)
      .on(RoomEvent.ParticipantDisconnected, refresh)
      .on(RoomEvent.ActiveSpeakersChanged, (sp) => setSpeaking(new Set(sp.map((p) => p.identity))))
      .on(RoomEvent.ParticipantPermissionsChanged, (_prev, p) => {
        if (p.identity !== r.localParticipant.identity) return;
        const can = !!r.localParticipant.permissions?.canPublish;
        setCanPublish(can);
        if (!can) setMicOn(false);
      })
      .on(RoomEvent.Reconnecting, () => setState("reconnecting"))
      .on(RoomEvent.Reconnected, () => { setState("connected"); refresh(); })
      .on(RoomEvent.Disconnected, () => setState("idle"))
      .on(RoomEvent.AudioPlaybackStatusChanged, () => setAudioBlocked(!r.canPlaybackAudio));
    r.connect(rtc.url, rtc.token).then(() => {
      setState("connected");
      setCanPublish(!!r.localParticipant.permissions?.canPublish);
      setAudioBlocked(!r.canPlaybackAudio);
      refresh();
    }, () => setState("error"));
    return () => { r.disconnect(); room.current = null; setLiveMics(new Set()); setSpeaking(new Set()); setMicOn(false); };
  }, [rtc?.url, rtc?.token]); // eslint-disable-line react-hooks/exhaustive-deps

  /** يعيد false إذا رفض المتصفح الوصول إلى الميكروفون */
  const setMic = useCallback(async (on: boolean) => {
    const r = room.current;
    if (!r) return true;
    try { await r.localParticipant.setMicrophoneEnabled(on); setMicOn(on); return true; }
    catch { setMicOn(false); return false; }
  }, []);
  const unlockAudio = useCallback(() => room.current?.startAudio().then(() => setAudioBlocked(false)), []);
  const disconnect = useCallback(() => room.current?.disconnect(), []);
  return { state, speaking, liveMics, canPublish, micOn, setMic, audioBlocked, unlockAudio, disconnect, audioBox };
}
