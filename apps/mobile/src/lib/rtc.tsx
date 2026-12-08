import { createElement, useEffect, useRef } from "react";
import { View, type StyleProp, type ViewStyle } from "react-native";
import type { Track, VideoTrack } from "livekit-client";

/** معاينة الويب للتطبيق: المتصفح يملك WebRTC، فنستخدم livekit-client مباشرةً */
export function ensureRtc() {}
export async function startAudio(_speaker: boolean) {}
export async function stopAudio() {}
/** في المتصفح يجب ربط مسار الصوت بعنصر audio ليُسمع */
export function attachAudio(track: Track) {
  const el = track.attach();
  el.style.display = "none";
  document.body.appendChild(el);
  return () => { track.detach(el); el.remove(); };
}
export async function setSpeakerOutput(_on: boolean) {}
/** المتصفح يختار مخرج الصوت بنفسه */
export const speakerSwitchSupported = false;
export const screenShareSupported = typeof navigator !== "undefined" && !!navigator.mediaDevices?.getDisplayMedia;

export function VideoSurface({ track, mirror, fit = "cover", style }: { track?: VideoTrack; mirror?: boolean; fit?: "cover" | "contain"; style?: StyleProp<ViewStyle> }) {
  const ref = useRef<HTMLVideoElement | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || !track) return;
    track.attach(el);
    return () => { track.detach(el); };
  }, [track]);
  return (
    <View style={style ?? { flex: 1 }}>
      {createElement("video", { ref, autoPlay: true, playsInline: true, muted: true, style: { width: "100%", height: "100%", objectFit: fit, transform: mirror ? "scaleX(-1)" : undefined, background: "#000" } })}
    </View>
  );
}
