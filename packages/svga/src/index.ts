/**
 * قارئ ملفات SVGA 2.0 المشترك بين الويب والتطبيق والخادم.
 * الملف = بيانات protobuf مضغوطة بـ zlib. نقرأ ما يلزم للعرض فقط:
 * الأبعاد والإطارات والصور والطبقات (شفافية + مستطيل + مصفوفة) والصوت.
 * الأشكال المتجهة والأقنعة ومسارات القص غير مدعومة، ويرفضها الخادم عند الرفع.
 */
import { unzlibSync } from "fflate";

export type Matrix = [number, number, number, number, number, number];
export type Frame = { alpha: number; x: number; y: number; w: number; h: number; m: Matrix };
export type Sprite = { imageKey: string; frames: Array<Frame | null> };
export type Audio = { key: string; startFrame: number; endFrame: number; startTime: number; totalTime: number };
export type Movie = {
  version: string; width: number; height: number; fps: number; frames: number;
  images: Record<string, Uint8Array>; sprites: Sprite[]; audios: Audio[];
  /** ميزات غير مدعومة وُجدت في الملف */
  unsupported: { shapes: boolean; matte: boolean; clip: boolean };
};

const ID: Matrix = [1, 0, 0, 1, 0, 0];
const td = typeof TextDecoder !== "undefined" ? new TextDecoder() : null;
const utf8 = (b: Uint8Array) => {
  if (td) return td.decode(b);
  let s = ""; for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]); return decodeURIComponent(escape(s));
};

/** قارئ protobuf بسيط على مستوى الحقول */
class R {
  p = 0; v: DataView;
  constructor(public b: Uint8Array, public end = b.length) { this.v = new DataView(b.buffer, b.byteOffset, b.byteLength); }
  more() { return this.p < this.end; }
  varint(): number {
    let r = 0, s = 0, c: number;
    do { c = this.b[this.p++]; if (s < 28) r |= (c & 0x7f) << s; else r += (c & 0x7f) * Math.pow(2, s); s += 7; } while (c & 0x80 && this.p < this.end);
    return r;
  }
  f32() { const x = this.v.getFloat32(this.p, true); this.p += 4; return x; }
  bytes() { const n = this.varint(); const o = this.b.subarray(this.p, this.p + n); this.p += n; return o; }
  sub() { const n = this.varint(); const r = new R(this.b, this.p + n); r.p = this.p; r.v = this.v; this.p += n; return r; }
  skip(wt: number) { if (wt === 0) this.varint(); else if (wt === 1) this.p += 8; else if (wt === 2) this.p += this.varint(); else if (wt === 5) this.p += 4; else throw new Error("svga_bad_wiretype"); }
  /** يقرأ عنصراً: يمر على الحقول ويستدعي fn(رقم الحقل، نوع الترميز) */
  each(fn: (field: number, wt: number) => boolean | void) {
    while (this.more()) { const k = this.varint(), f = k >>> 3, wt = k & 7; if (!fn(f, wt)) this.skip(wt); }
  }
}

function readFrame(r: R, flags: Movie["unsupported"]): Frame | null {
  let alpha = 0, x = 0, y = 0, w = 0, h = 0; const m: Matrix = [...ID];
  r.each((f, wt) => {
    if (f === 1 && wt === 5) { alpha = r.f32(); return true; }
    if (f === 2 && wt === 2) { const s = r.sub(); s.each((g, w2) => { if (w2 !== 5) return false; const v = s.f32(); if (g === 1) x = v; else if (g === 2) y = v; else if (g === 3) w = v; else if (g === 4) h = v; return true; }); return true; }
    if (f === 3 && wt === 2) { const s = r.sub(); m[0] = 0; m[3] = 0; s.each((g, w2) => { if (w2 !== 5 || g < 1 || g > 6) return false; m[g - 1] = s.f32(); return true; }); return true; }
    if (f === 4 && wt === 2) { if (r.bytes().length) flags.clip = true; return true; }
    if (f === 5 && wt === 2) { r.bytes(); flags.shapes = true; return true; }
  });
  return alpha > 0.002 && w > 0 && h > 0 ? { alpha, x, y, w, h, m } : null;
}

/** يفك ضغط ملف SVGA ويقرأه؛ يرمي خطأً واضحاً لملفات 1.x (ZIP) أو التالفة */
export function decodeSvga(input: Uint8Array): Movie {
  if (input[0] === 0x50 && input[1] === 0x4b) throw new Error("svga_v1_unsupported");
  let raw: Uint8Array;
  try { raw = unzlibSync(input); } catch { throw new Error("svga_corrupt"); }
  const r = new R(raw);
  const mv: Movie = { version: "", width: 0, height: 0, fps: 20, frames: 0, images: {}, sprites: [], audios: [], unsupported: { shapes: false, matte: false, clip: false } };
  r.each((f, wt) => {
    if (f === 1 && wt === 2) { mv.version = utf8(r.bytes()); return true; }
    if (f === 2 && wt === 2) {
      const s = r.sub(); s.each((g, w2) => {
        if (g === 1 && w2 === 5) mv.width = s.f32(); else if (g === 2 && w2 === 5) mv.height = s.f32(); else if (g === 3 && w2 === 0) mv.fps = s.varint(); else if (g === 4 && w2 === 0) mv.frames = s.varint(); else return false;
        return true;
      }); return true;
    }
    if (f === 3 && wt === 2) {
      const s = r.sub(); let k = "", v: Uint8Array = new Uint8Array();
      s.each((g, w2) => { if (w2 !== 2) return false; if (g === 1) k = utf8(s.bytes()); else if (g === 2) v = s.bytes(); else return false; return true; });
      mv.images[k] = v; return true;
    }
    if (f === 4 && wt === 2) {
      const s = r.sub(); const sp: Sprite = { imageKey: "", frames: [] };
      s.each((g, w2) => {
        if (g === 1 && w2 === 2) { sp.imageKey = utf8(s.bytes()); return true; }
        if (g === 2 && w2 === 2) { sp.frames.push(readFrame(s.sub(), mv.unsupported)); return true; }
        if (g === 3 && w2 === 2) { if (s.bytes().length) mv.unsupported.matte = true; return true; }
      });
      mv.sprites.push(sp); return true;
    }
    if (f === 5 && wt === 2) {
      const s = r.sub(); const a: Audio = { key: "", startFrame: 0, endFrame: 0, startTime: 0, totalTime: 0 };
      s.each((g, w2) => {
        if (g === 1 && w2 === 2) { a.key = utf8(s.bytes()); return true; }
        if (w2 !== 0) return false;
        const v = s.varint(); if (g === 2) a.startFrame = v; else if (g === 3) a.endFrame = v; else if (g === 4) a.startTime = v; else if (g === 5) a.totalTime = v; else return false; return true;
      });
      mv.audios.push(a); return true;
    }
  });
  if (!mv.width || !mv.height || !mv.frames) throw new Error("svga_corrupt");
  return mv;
}

/** نوع الصورة/الصوت من أول البايتات */
export function sniff(b: Uint8Array): "png" | "jpeg" | "webp" | "mp3" | "unknown" {
  if (b[0] === 0x89 && b[1] === 0x50) return "png";
  if (b[0] === 0xff && b[1] === 0xd8) return "jpeg";
  if (b[0] === 0x52 && b[1] === 0x49 && b[8] === 0x57) return "webp";
  if ((b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0)) return "mp3";
  return "unknown";
}

/** ملخص للتحقق من الملف عند الرفع (يستخدمه الخادم) */
export function inspectSvga(input: Uint8Array) {
  const mv = decodeSvga(input);
  const audioKeys = new Set(mv.audios.map((a) => a.key));
  const images = Object.entries(mv.images).filter(([k]) => !audioKeys.has(k));
  const badImage = images.find(([, v]) => !["png", "jpeg", "webp"].includes(sniff(v)));
  return {
    version: mv.version, width: mv.width, height: mv.height, fps: mv.fps, frames: mv.frames,
    durationMs: Math.round((mv.frames / Math.max(1, mv.fps)) * 1000), sprites: mv.sprites.length, images: images.length,
    hasAudio: mv.audios.some((a) => mv.images[a.key] && sniff(mv.images[a.key]) === "mp3"),
    unsupported: mv.unsupported, badImage: badImage?.[0] ?? null,
  };
}

/** يحوّل مصفوفة أفينية إلى إزاحة/دوران/انحراف/مقياس (لمحركات لا تقبل matrix مباشرة) */
export function decompose([a, b, c, d, tx, ty]: Matrix) {
  const sx = Math.hypot(a, b) || 1e-6, rot = Math.atan2(b, a), det = a * d - b * c, sy = det / sx;
  const skew = Math.atan2(a * c + b * d, det || 1e-6);
  return { tx, ty, rot, skew, sx, sy };
}

/** يضرب مصفوفتين أفينيتين */
export const mul = (m: Matrix, n: Matrix): Matrix => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
