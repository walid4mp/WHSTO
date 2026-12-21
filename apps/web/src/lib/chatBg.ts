/**
 * خلفيات المحادثة لكل عضو (تُحفظ في conversation_members.background):
 * preset:<name> | color:#rrggbb | gradient:#a,#b | anim:<name> | media:<uuid>
 * التعريفات نفسها في الجوال (apps/mobile/src/lib/chatBg.ts) حتى تبدو الخلفية واحدة على المنصتين.
 */
import type { CSSProperties } from "react";

export const BG_PRESETS: Record<string, CSSProperties> = {
  whsto: { background: "radial-gradient(circle at 20% 15%, rgba(140,92,255,.35), transparent 40%), radial-gradient(circle at 85% 80%, rgba(245,184,61,.22), transparent 42%), #120b22" },
  night: { background: "radial-gradient(circle at 70% 20%, rgba(80,110,255,.28), transparent 45%), linear-gradient(180deg, #0b1024, #070812)" },
  dunes: { background: "linear-gradient(170deg, #3a1d0f 0%, #6b3a1c 45%, #2a1408 100%)" },
  forest: { background: "radial-gradient(circle at 30% 30%, rgba(60,170,110,.25), transparent 50%), linear-gradient(160deg, #0d2018, #07120d)" },
  rose: { background: "radial-gradient(circle at 80% 10%, rgba(255,120,170,.3), transparent 45%), linear-gradient(200deg, #2a0f1f, #12060d)" },
};
export const BG_COLORS = ["#120b22", "#0f1b2d", "#1d1d1f", "#13261c", "#2b1220", "#2a2410", "#f4efe6", "#e8eef7"];
export const BG_GRADIENTS: Array<[string, string]> = [["#3b1d7a", "#0d0a1f"], ["#0f3b5c", "#07121f"], ["#5c1f3b", "#16060d"], ["#1f5c44", "#061610"], ["#7a4d12", "#1f1205"], ["#2e2e3a", "#0b0b10"]];
export const BG_ANIMS = ["aurora", "waves", "stars"] as const;

const LIGHT = new Set(["#f4efe6", "#e8eef7"]);

/** نمط CSS للخلفية، وما إذا كانت فاتحة (لتبديل لون النصوص الفرعية فوقها) */
export function chatBgStyle(value: string | null | undefined, mediaUrl?: string | null): { style: CSSProperties; className: string; light: boolean } {
  if (!value) return { style: {}, className: "", light: false };
  const [kind, rest = ""] = [value.slice(0, value.indexOf(":")), value.slice(value.indexOf(":") + 1)];
  if (kind === "preset" && BG_PRESETS[rest]) return { style: BG_PRESETS[rest], className: "has-bg", light: false };
  if (kind === "color" && /^#[0-9a-f]{6}$/i.test(rest)) return { style: { background: rest }, className: "has-bg", light: LIGHT.has(rest.toLowerCase()) };
  if (kind === "gradient") {
    const [a, b] = rest.split(",");
    if (/^#[0-9a-f]{6}$/i.test(a ?? "") && /^#[0-9a-f]{6}$/i.test(b ?? "")) return { style: { background: `linear-gradient(160deg, ${a}, ${b})` }, className: "has-bg", light: false };
  }
  if (kind === "anim" && (BG_ANIMS as readonly string[]).includes(rest)) return { style: {}, className: `has-bg chat-anim-${rest}`, light: false };
  if (kind === "media" && mediaUrl) return { style: { backgroundImage: `linear-gradient(rgba(0,0,0,.35), rgba(0,0,0,.35)), url("${mediaUrl}")`, backgroundSize: "cover", backgroundPosition: "center" }, className: "has-bg", light: false };
  return { style: {}, className: "", light: false };
}
