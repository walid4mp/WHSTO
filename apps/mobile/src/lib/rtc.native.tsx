import { Platform, type StyleProp, type ViewStyle } from "react-native";
import { registerGlobals, AudioSession, AndroidAudioTypePresets, VideoView } from "@livekit/react-native";
import type { Track, VideoTrack } from "livekit-client";

/** طبقة LiveKit الأصلية (Android/iOS): WebRTC أصلي، جلسة صوت للجهاز، وعرض الفيديو عبر VideoView */
let registered = false;
export function ensureRtc() {
  if (registered) return;
  registerGlobals();
  registered = true;
}
/** speaker=true لمكبّر الصوت (غرف وبث وفيديو)، وfalse لسماعة الأذن (مكالمة صوتية) */
export async function startAudio(speaker: boolean) {
  await AudioSession.configureAudio({
    android: { preferredOutputList: speaker ? ["bluetooth", "headset", "speaker", "earpiece"] : ["bluetooth", "headset", "earpiece", "speaker"], audioTypeOptions: AndroidAudioTypePresets.communication },
    ios: { defaultOutput: speaker ? "speaker" : "earpiece" },
  }).catch(() => {});
  await AudioSession.startAudioSession().catch(() => {});
}
export async function stopAudio() { await AudioSession.stopAudioSession().catch(() => {}); }
/** على الجهاز يُشغَّل الصوت البعيد تلقائياً */
export function attachAudio(_track: Track) { return () => {}; }
/** تبديل مخرج الصوت أثناء المكالمة: مكبّر الصوت أو سماعة الأذن (تتقدّم السماعات وبلوتوث تلقائياً عند توصيلها) */
export async function setSpeakerOutput(on: boolean) {
  const id = Platform.OS === "ios" ? (on ? "force_speaker" : "default") : (on ? "speaker" : "earpiece");
  await AudioSession.selectAudioOutput(id).catch(() => {});
}
export const speakerSwitchSupported = true;
/** Android: خدمة MediaProjection مفعّلة في الإضافة؛ iOS يحتاج Broadcast Extension غير مضافة بعد */
export const screenShareSupported = Platform.OS === "android";

export function VideoSurface({ track, mirror, fit = "cover", style }: { track?: VideoTrack; mirror?: boolean; fit?: "cover" | "contain"; style?: StyleProp<ViewStyle> }) {
  return <VideoView videoTrack={track} mirror={mirror} objectFit={fit} style={(style ?? { flex: 1 }) as ViewStyle} />;
}
