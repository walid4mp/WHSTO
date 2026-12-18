import { useEffect, useRef, useState, type CSSProperties } from "react";
import { useMotion } from "../lib/motion";

/** خلفية الملف الشخصي كما يعيدها الخادم (الخادم يحذفها إذا لم تعد الصلاحية فعّالة) */
export type ProfileBg = { kind: "gradient" | "light" | "seasonal" | "tier" | "video" | "animated_image"; preset?: string; mediaId?: string; url?: string; poster?: string };

/** ألوان كل إعداد جاهز (الحركة نفسها في motion.css وتتوقف مع «تقليل الحركة») */
const PRESET_COLORS: Record<string, string[]> = {
  aurora: ["#1b0b3a", "#5b21b6", "#0ea5a4", "#7c3aed"],
  sunset: ["#3b0a2a", "#be185d", "#f97316", "#facc15"],
  royal: ["#0c0718", "#4c1d95", "#d4a72c", "#2e1065"],
  ocean: ["#031a2e", "#0e7490", "#38bdf8", "#1e3a8a"],
  neon: ["#0a0014", "#c026d3", "#22d3ee", "#7c3aed"],
  sparkles: ["#120a24", "#3b1d7a", "#120a24"],
  glow: ["#0d0820", "#6d28d9", "#0d0820"],
  stars: ["#02010a", "#1e1b4b", "#02010a"],
  ramadan: ["#06122b", "#1e3a8a", "#0f766e"],
  eid: ["#12052b", "#7c3aed", "#d4a72c"],
  winter: ["#0b1a2e", "#3b82f6", "#e0f2fe"],
  summer: ["#3a1500", "#f59e0b", "#fb7185"],
  newyear: ["#05010f", "#312e81", "#be185d"],
  vip_gold: ["#1a1203", "#b8860b", "#f5d061", "#7a5a00"],
  verified_royal: ["#0f0726", "#5b21b6", "#d4a72c", "#1e1b4b"],
  creator_neon: ["#05000f", "#db2777", "#8b5cf6", "#06b6d4"],
};
/** رموز تُرسم فوق الخلفيات الموسمية وخلفيات الإضاءة */
const PRESET_GLYPHS: Record<string, string[]> = {
  ramadan: ["🌙", "✨", "🏮"], eid: ["🎉", "✨", "🌙"], winter: ["❄️", "❄", "✦"], summer: ["☀️", "🌴", "✦"], newyear: ["🎆", "✨", "🎇"],
  sparkles: ["✦", "✧", "✦"], stars: ["✦", "·", "✧"], vip_gold: ["✦", "♛"], creator_neon: ["✦"],
};

const rand = (i: number, s: number) => { const x = Math.sin(i * 12.9898 + s * 78.233) * 43758.5453; return x - Math.floor(x); };

export function presetStyle(preset?: string): CSSProperties {
  const c = PRESET_COLORS[preset ?? ""] ?? PRESET_COLORS.aurora;
  return { backgroundImage: `linear-gradient(120deg, ${[...c, c[0]].join(", ")})` };
}

export function ProfileBackground({ bg, cover, testId = "profile-bg" }: { bg: ProfileBg | null | undefined; cover?: string | null; testId?: string }) {
  const { reduced } = useMotion();
  const vid = useRef<HTMLVideoElement>(null);
  // الفيديو يعمل فقط وهو ظاهر على الشاشة (توفير البطارية والبيانات)
  useEffect(() => {
    const v = vid.current;
    if (!v || reduced) return;
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) v.play().catch(() => {}); else v.pause(); });
    io.observe(v);
    return () => io.disconnect();
  }, [reduced, bg?.url]);
  if (!bg) return cover ? <img src={cover} alt="" /> : null;
  if (bg.kind === "video") {
    return reduced
      ? <img src={bg.poster ?? cover ?? ""} alt="" data-testid={testId} data-kind="video" data-still="true" />
      : <video ref={vid} src={bg.url} poster={bg.poster} muted loop playsInline autoPlay preload="metadata" data-testid={testId} data-kind="video" />;
  }
  if (bg.kind === "animated_image") return <img src={reduced ? bg.poster ?? bg.url : bg.url} alt="" data-testid={testId} data-kind="animated_image" data-still={reduced ? "true" : undefined} />;
  const glyphs = bg.kind === "light" || bg.kind === "seasonal" || bg.kind === "tier" ? PRESET_GLYPHS[bg.preset ?? ""] ?? [] : [];
  return (
    <div className={`pbg pbg-${bg.kind} pbg-${bg.preset}`} style={presetStyle(bg.preset)} data-testid={testId} data-kind={bg.kind} data-preset={bg.preset}>
      {bg.kind === "light" && bg.preset === "glow" && <span className="pbg-glow" />}
      {(bg.kind === "tier" || bg.preset === "royal") && <span className="pbg-shine" />}
      {glyphs.length > 0 && Array.from({ length: 14 }, (_, i) => (
        <span key={i} className="pbg-glyph" style={{ insetInlineStart: `${rand(i, 1) * 96}%`, top: `${rand(i, 2) * 90}%`, fontSize: 8 + rand(i, 3) * 14, ["--d" as string]: `${3 + rand(i, 4) * 5}s`, ["--delay" as string]: `${-rand(i, 5) * 6}s` }}>{glyphs[i % glyphs.length]}</span>
      ))}
    </div>
  );
}

/** الصورة الشخصية المتحركة: تتحرك في الملف الشخصي فقط، وتتوقف مع «تقليل الحركة» أو خارج الشاشة */
export function AnimatedAvatar({ anim, still, name, size }: { anim: string; still?: string | null; name: string; size: number }) {
  const { reduced } = useMotion();
  const [visible, setVisible] = useState(true);
  const ref = useRef<HTMLImageElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setVisible(e.isIntersecting));
    io.observe(el);
    return () => io.disconnect();
  }, []);
  const src = reduced || !visible ? still ?? anim : anim;
  return <img ref={ref} src={src} alt={name} width={size} height={size} className="avatar" data-testid="avatar-anim" data-still={src !== anim ? "true" : undefined} style={{ width: size, height: size, borderRadius: "50%", objectFit: "cover", display: "block" }} />;
}
