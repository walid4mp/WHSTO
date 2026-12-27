import { useEffect, useRef, useState } from "react";
import { useI18n } from "../lib/i18n";
import { usePlaybackHeld, useVideoMuted } from "../lib/playback";
import { Icon } from "./Icon";

/**
 * فيديو منشور. في الخلاصة (autoPlay): يعمل حين يظهر 60% منه على الأقل ويتوقف حين يخرج،
 * مكتوماً حسب تفضيل المستخدم. خارجها: بعناصر تحكم ويخضع لقاعدة "مقطع واحد فقط".
 * عند الخطأ: رسالة وزر إعادة محاولة.
 */
export function FeedVideo({ src, poster, autoPlay }: { src?: string; poster?: string; autoPlay?: boolean }) {
  const { t } = useI18n();
  const v = useRef<HTMLVideoElement>(null);
  const [muted, setMuted] = useVideoMuted();
  const held = usePlaybackHeld();
  const [visible, setVisible] = useState(false);
  const [failed, setFailed] = useState(false);
  const own = useRef(false); // تغيير الكتم من الكود وليس من المستخدم

  useEffect(() => {
    const el = v.current;
    if (!autoPlay || !el || typeof IntersectionObserver === "undefined") return;
    const ob = new IntersectionObserver(([e]) => setVisible(e.intersectionRatio >= 0.6), { threshold: [0, 0.6, 1] });
    ob.observe(el);
    return () => ob.disconnect();
  }, [autoPlay]);

  useEffect(() => {
    const el = v.current;
    if (!el || !autoPlay || failed) return;
    if (visible && !held) {
      own.current = true; el.muted = muted; own.current = false;
      // المتصفح قد يرفض التشغيل بصوت دون تفاعل: نعيد المحاولة مكتوماً دون تغيير تفضيل المستخدم
      el.play().catch(() => { own.current = true; el.muted = true; own.current = false; el.play().catch(() => {}); });
    } else if (!el.paused) el.pause();
  }, [visible, held, muted, autoPlay, failed]);

  // إيقاف كامل عند إزالة العنصر (مغادرة الصفحة)
  useEffect(() => () => { const el = v.current; if (el) { el.pause(); el.removeAttribute("src"); el.load(); } }, []);

  const retry = () => { setFailed(false); const el = v.current; if (el) { el.load(); if (autoPlay && visible) el.play().catch(() => {}); } };
  return (
    <div className="feed-video">
      <video ref={v} data-media="" src={src} poster={poster} controls playsInline loop={autoPlay} preload="metadata" muted={autoPlay ? muted : undefined}
        onError={() => setFailed(true)}
        onVolumeChange={(e) => { if (autoPlay && !own.current) setMuted(e.currentTarget.muted); }} />
      {failed && (
        <div className="feed-video-error" role="alert" data-testid="video-error">
          <Icon name="alert" size={22} /><span>{t("video.failed")}</span>
          <button type="button" className="btn btn-sm" onClick={retry} data-testid="video-retry">{t("common.retry")}</button>
        </div>
      )}
    </div>
  );
}
