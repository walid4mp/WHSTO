import { useEffect, useState } from "react";
import { View } from "react-native";
import { api } from "../../lib/api";
import { useI18n } from "../../lib/i18n";
import { C } from "../../lib/theme";

/** شكل موجة الموسيقى (يحسبه الخادم ويخزنه) مع إبراز الجزء المقصوص المستخدم في الريل */
export function MusicWaveform({ trackId, mediaId, duration, start, end }: { trackId?: string; mediaId?: string; duration: number; start: number; end?: number }) {
  const { t } = useI18n();
  const [peaks, setPeaks] = useState<number[] | null>(null);
  useEffect(() => {
    setPeaks(null);
    if (!trackId && !mediaId) return;
    let alive = true;
    const q = trackId ? `trackId=${encodeURIComponent(trackId)}` : `mediaId=${encodeURIComponent(mediaId!)}`;
    api<{ peaks: number[] }>(`/music/waveform?${q}`).then((r) => alive && setPeaks(r.peaks), () => {});
    return () => { alive = false; };
  }, [trackId, mediaId]);
  if (!peaks?.length || !duration) return null;
  const a = start / duration, b = (end ?? duration) / duration;
  return (
    <View testID="music-waveform" accessible accessibilityLabel={t("reels.waveform")} style={{ flexDirection: "row", alignItems: "center", gap: 1, height: 40, direction: "ltr" }}>
      {peaks.map((p, i) => {
        const x = (i + 0.5) / peaks.length;
        return <View key={i} style={{ flex: 1, height: `${Math.max(6, p * 100)}%`, borderRadius: 2, backgroundColor: x >= a && x <= b ? C.violet : C.border }} />;
      })}
    </View>
  );
}
