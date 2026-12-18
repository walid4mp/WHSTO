// أدوات كتابة ملفات SVGA 2.0 (protobuf + zlib) وبناء الحركة إطاراً بإطار
const pb = require("protobufjs"), zlib = require("zlib"), fs = require("fs");
const root = pb.loadSync(__dirname + "/svga.proto");
const Movie = root.lookupType("com.opensource.svga.MovieEntity");

/** مصفوفة أفينية: [a,b,c,d,tx,ty] تعمل على النقطة (x,y) → (a x + c y + tx, b x + d y + ty) */
const mul = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
const T = (x, y) => [1, 0, 0, 1, x, y];
const Sc = (sx, sy = sx) => [sx, 0, 0, sy, 0, 0];
const Rot = (r) => [Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), 0, 0];
const chain = (...ms) => ms.reduce((a, b) => mul(a, b));

const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const ease = {
  outCubic: (t) => 1 - Math.pow(1 - t, 3),
  inCubic: (t) => t * t * t,
  inOut: (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
  outBack: (t, s = 1.7) => 1 + (s + 1) * Math.pow(t - 1, 3) + s * Math.pow(t - 1, 2),
  outElastic: (t) => (t === 0 || t === 1 ? t : Math.pow(2, -10 * t) * Math.sin((t * 10 - 0.75) * ((2 * Math.PI) / 3)) + 1),
};
/** تقدّم محصور بين إطارين */
const prog = (f, a, b) => clamp((f - a) / Math.max(1, b - a));

/** مولّد عشوائي حتمي لنتائج ثابتة عند كل بناء */
function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

class Movie2 {
  constructor({ width, height, fps, frames }) { this.p = { viewBoxWidth: width, viewBoxHeight: height, fps, frames }; this.images = {}; this.sprites = []; this.audios = []; }
  image(key, buf) { this.images[key] = buf; return key; }
  /**
   * يضيف طبقة: fn(f) تُرجع null (مخفية) أو { alpha, m } حيث m مصفوفة تنقل مستطيل الصورة (0,0,w,h)
   * w,h أبعاد الرسم بوحدات viewBox
   */
  sprite(key, w, h, fn) {
    const frames = [];
    for (let f = 0; f < this.p.frames; f++) {
      const r = fn(f);
      if (!r || r.alpha <= 0.003) { frames.push({ alpha: 0 }); continue; }
      const [a, b, c, d, tx, ty] = r.m;
      frames.push({ alpha: clamp(r.alpha), layout: { x: 0, y: 0, width: w, height: h }, transform: { a, b, c, d, tx, ty } });
    }
    this.sprites.push({ imageKey: key, frames });
  }
  audio(key, buf, totalMs, startFrame = 0) { this.images[key] = buf; this.audios.push({ audioKey: key, startFrame, endFrame: this.p.frames, startTime: 0, totalTime: totalMs }); }
  write(file) {
    const msg = Movie.fromObject({ version: "2.0.0", params: this.p, images: this.images, sprites: this.sprites, audios: this.audios });
    const buf = zlib.deflateSync(Movie.encode(msg).finish(), { level: 9 });
    fs.writeFileSync(file, buf);
    return buf.length;
  }
}

/** موضع صورة بمركزها عند (cx,cy) مع مقياس ودوران ونقل إضافي */
const place = (w, h, cx, cy, s = 1, r = 0, extra) => chain(...(extra ? [extra] : []), T(cx, cy), Rot(r), Sc(s), T(-w / 2, -h / 2));

module.exports = { Movie2, mul, T, Sc, Rot, chain, clamp, lerp, ease, prog, rng, place, Movie };
