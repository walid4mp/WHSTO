import { useEffect, useState } from "react";
import { api } from "../../lib/api";
import { useI18n } from "../../lib/i18n";

/** شكل موجة الموسيقى (يحسبه الخادم مرة ويخزنه) مع إبراز الجزء المقصوص المستخدم في الريل */
export function MusicWaveform({ trackId, mediaId, duration, start, end }: { trackId?: string; mediaId?: string; duration: number; start: number; end?: number }) {
  const { t } = useI18n();
  const [peaks, setPeaks] = useState<number[] | null>(null);
  useEffect(() => {
    setPeaks(null);
    if (!trackId && !mediaId) return;
    let alive = true;
    api<{ peaks: number[] }>("/music/waveform", { query: trackId ? { trackId } : { mediaId } }).then((r) => alive && setPeaks(r.peaks), () => {});
    return () => { alive = false; };
  }, [trackId, mediaId]);
  if (!peaks?.length || !duration) return null;
  const a = start / duration, b = (end ?? duration) / duration;
  return (
    <div className="music-wave" role="img" aria-label={t("reels.waveform")} data-testid="music-waveform">
      {peaks.map((p, i) => {
        const x = (i + 0.5) / peaks.length;
        return <span key={i} className={x >= a && x <= b ? "on" : ""} style={{ height: `${Math.max(6, p * 100)}%` }} />;
      })}
    </div>
  );
}
