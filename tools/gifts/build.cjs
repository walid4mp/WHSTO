// المرحلة 2: تركيب حركة الهدايا وكتابة ملفات SVGA
const fs = require("fs"), path = require("path");
const { Movie2, T, Sc, Rot, chain, clamp, lerp, ease, prog, rng, place } = require("./svgalib.cjs");
const [ART, SND, OUT] = process.argv.slice(2); fs.mkdirSync(OUT, { recursive: true });
const png = (n) => fs.readFileSync(path.join(ART, n + ".png"));
const dims = (b) => [b.readUInt32BE(16), b.readUInt32BE(20)];
/** يضيف صورة ويعيد أبعادها */
function img(m, n, scale = 1) { const b = png(n); m.image(n, b); const [w, h] = dims(b); return [n, w * scale, h * scale]; }
const fadeIO = (f, a, b, total, out = 10) => Math.min(prog(f, a, a + Math.max(1, b)), 1 - prog(f, total - out, total));

/** نجوم لمعان متلألئة حول نقطة */
function twinkles(m, key, w, cx, cy, rx, ry, n, seed, from, to, size = 0.5) {
  const R = rng(seed);
  for (let i = 0; i < n; i++) {
    const x = cx + (R() - 0.5) * 2 * rx, y = cy + (R() - 0.5) * 2 * ry, st = from + Math.floor(R() * (to - from - 12)), len = 10 + Math.floor(R() * 14), s = size * (0.5 + R() * 0.9), spin = (R() - 0.5) * 0.3;
    m.sprite(key, w, w, (f) => { const p = (f - st) / len; if (p < 0 || p > 1) return null; const k = Math.sin(p * Math.PI); return { alpha: k, m: place(w, w, x, y, s * k, spin * f) }; });
  }
}
/** انفجار جسيمات من مركز */
function burst(m, key, w, cx, cy, n, seed, at, len, dist, size = 0.6, gravity = 0) {
  const R = rng(seed);
  for (let i = 0; i < n; i++) {
    const a = R() * Math.PI * 2, d = dist * (0.4 + R() * 0.6), s = size * (0.5 + R());
    m.sprite(key, w, w, (f) => { const p = (f - at) / len; if (p < 0 || p > 1) return null; const e = ease.outCubic(p); return { alpha: 1 - p, m: place(w, w, cx + Math.cos(a) * d * e, cy + Math.sin(a) * d * e + gravity * p * p, s * (1 - p * 0.5)) }; });
  }
}
/** حلقة موجة صدمية تتسع */
function shock(m, key, cx, cy, at, len, maxS, squash = 1) {
  m.sprite(key, 256, 256, (f) => { const p = (f - at) / len; if (p < 0 || p > 1) return null; const e = ease.outCubic(p); return { alpha: 1 - p, m: chain(T(cx, cy), Sc(maxS * e, maxS * e * squash), T(-128, -128)) }; });
}
function title(m, n, cx, cy, at, total) {
  const [k, w, h] = img(m, n);
  m.sprite(k, w, h, (f) => { const p = prog(f, at, at + 14); if (p <= 0) return null; return { alpha: Math.min(p * 1.5, 1 - prog(f, total - 10, total)), m: place(w, h, cx, cy, lerp(0.6, 1, ease.outBack(p)) * (1 + 0.015 * Math.sin(f * 0.2))) }; });
}
const sound = (m, n, fps, frames) => { const b = fs.readFileSync(path.join(SND, n + ".mp3")); m.audio("audio0", b, Math.round((frames / fps) * 1000)); };
const done = (name, m) => console.log(name, (m.write(path.join(OUT, name + ".svga")) / 1024).toFixed(0) + "KB");

// ═════════════ WHSTO GALAXY ═════════════
{
  const fps = 24, F = 112, W = 400, H = 700, cx = 200, cy = 330; const m = new Movie2({ width: W, height: H, fps, frames: F });
  const [sf, sw, sh] = img(m, "starfield");
  m.sprite(sf, sw, sh, (f) => ({ alpha: fadeIO(f, 0, 14, F, 12) * 0.9, m: place(sw, sh, W / 2, H / 2, 1 + f * 0.0012) }));
  const [gv] = img(m, "glow-violet"); m.sprite(gv, 256, 256, (f) => ({ alpha: fadeIO(f, 4, 20, F, 12) * (0.7 + 0.2 * Math.sin(f * 0.12)), m: chain(T(cx, cy), Sc(2.6, 1.6), T(-128, -128)) }));
  const [gk, gw, gh] = img(m, "galaxy");
  const tilt = -0.28, squash = 0.46;
  const gScale = (f) => (f < 34 ? ease.outBack(prog(f, 0, 34)) * 1.08 : f > 92 ? 1.08 * (1 - ease.inCubic(prog(f, 92, F))) : 1.08);
  const gM = (f, s) => chain(T(cx, cy), Rot(tilt), Sc(s, s * squash), Rot(-f * 0.045 - 1.2), T(-gw / 2, -gh / 2)); void 0;
  // كواكب في مدارات حول المجرة (نسخة خلفية وأمامية حسب العمق)
  const planets = [["planet-violet", 175, 0.0, 0.03, 0.62], ["planet-gold", 130, 2.2, 0.045, 0.6], ["planet-blue", 205, 4.1, 0.025, 0.75]];
  const orbit = (f, [, R, ph, sp], depthFront) => {
    const a = ph + f * sp, z = Math.sin(a), x = Math.cos(a) * R, y = z * R * squash; const px = cx + x * Math.cos(tilt) - y * Math.sin(tilt), py = cy + x * Math.sin(tilt) + y * Math.cos(tilt);
    if ((z > 0) !== depthFront) return null; const k = prog(f, 20, 40) * (1 - prog(f, 90, 104)); return { alpha: k, px, py, s: 0.72 + 0.28 * z };
  };
  const pkeys = planets.map((p) => img(m, p[0]));
  pkeys.forEach(([k, w, h], i) => m.sprite(k, w, h, (f) => { const o = orbit(f, planets[i], false); return o && { alpha: o.alpha, m: place(w, h, o.px, o.py, o.s * planets[i][4]) }; }));
  m.sprite(gk, gw, gh, (f) => ({ alpha: fadeIO(f, 0, 10, F, 4), m: gM(f, gScale(f)) }));
  const [gg] = img(m, "glow-gold"); m.sprite(gg, 256, 256, (f) => ({ alpha: fadeIO(f, 6, 20, F, 6) * (0.75 + 0.25 * Math.sin(f * 0.3)), m: place(256, 256, cx, cy, 0.55 + 0.08 * Math.sin(f * 0.17) + (f > 96 ? prog(f, 96, 104) * 1.4 : 0)) }));
  pkeys.forEach(([k, w, h], i) => m.sprite(k, w, h, (f) => { const o = orbit(f, planets[i], true); return o && { alpha: o.alpha, m: place(w, h, o.px, o.py, o.s * planets[i][4]) }; }));
  const [st] = img(m, "streak");
  [[10, -40, 120, 0.5], [38, 450, 60, 2.6], [66, -40, 520, -0.35]].forEach(([at, x0, y0, ang]) => m.sprite(st, 160, 8, (f) => { const p = (f - at) / 16; if (p < 0 || p > 1) return null; const d = 520 * p; return { alpha: Math.sin(p * Math.PI), m: chain(T(x0 + Math.cos(ang) * d, y0 + Math.sin(ang) * d), Rot(ang), T(-160, -4)) }; }));
  shock(m, img(m, "ring-violet")[0], cx, cy, 22, 22, 2.4, squash);
  twinkles(m, img(m, "spark-gold")[0], 64, cx, cy, 190, 260, 16, 5, 10, F - 10, 0.55);
  twinkles(m, img(m, "spark-violet")[0], 64, cx, cy, 170, 230, 12, 9, 16, F - 10, 0.45);
  burst(m, img(m, "dot-gold")[0], 24, cx, cy, 26, 3, 22, 30, 230, 0.7);
  burst(m, img(m, "dot-violet")[0], 24, cx, cy, 30, 6, 98, 14, 260, 0.8);
  title(m, "title-galaxy", cx, 600, 42, F);
  sound(m, "galaxy", fps, F); done("whsto-galaxy", m);
}

// ═════════════ WHSTO ROYAL ═════════════
{
  const fps = 24, F = 112, W = 400, H = 700, cx = 200, cy = 330; const m = new Movie2({ width: W, height: H, fps, frames: F });
  const [rg] = img(m, "rays-gold"); m.sprite(rg, 512, 512, (f) => ({ alpha: fadeIO(f, 26, 16, F, 12) * 0.85, m: place(512, 512, cx, cy, 1.05 + 0.04 * Math.sin(f * 0.1), f * 0.012) }));
  const [rv] = img(m, "rays-violet"); m.sprite(rv, 512, 512, (f) => ({ alpha: fadeIO(f, 30, 16, F, 12) * 0.5, m: place(512, 512, cx, cy, 0.9, -f * 0.018) }));
  const [gg] = img(m, "glow-gold"); m.sprite(gg, 256, 256, (f) => ({ alpha: fadeIO(f, 20, 14, F, 12), m: place(256, 256, cx, cy, 1.5 + 0.12 * Math.sin(f * 0.15)) }));
  // التاج: ينزل من الأعلى مع دوران كامل ثم يتمايل
  const crownPos = (f) => {
    const p = prog(f, 0, 30), y = f < 30 ? lerp(-160, cy, ease.outCubic(p)) : cy + 6 * Math.sin((f - 30) * 0.12);
    let yaw = f < 30 ? 360 * 2 * (1 - ease.outCubic(p)) : 22 * Math.sin((f - 30) * 0.08);
    const land = f >= 30 && f < 42 ? 1 + 0.08 * Math.sin(prog(f, 30, 42) * Math.PI) : 1;
    const s = (f < 30 ? lerp(0.55, 1, p) : land) * (f > 100 ? 1 + prog(f, 100, F) * 0.25 : 1);
    return { y, idx: ((Math.round(yaw / 9) % 40) + 40) % 40, s };
  };
  for (let i = 0; i < 40; i++) {
    const [k, w, h] = img(m, "crown-" + String(i).padStart(2, "0"));
    m.sprite(k, w, h, (f) => { const c = crownPos(f); if (c.idx !== i) return null; return { alpha: 1 - prog(f, 102, F), m: place(w, h, cx, c.y, c.s * 1.05) }; });
  }
  shock(m, img(m, "ring-gold")[0], cx, cy + 40, 30, 20, 2.6, 0.45);
  burst(m, img(m, "dot-gold")[0], 24, cx, cy + 30, 30, 4, 30, 26, 210, 0.75);
  twinkles(m, img(m, "spark-gold")[0], 64, cx, cy - 10, 150, 150, 18, 12, 30, F - 8, 0.5);
  twinkles(m, img(m, "spark-blue")[0], 64, cx, cy - 10, 120, 110, 10, 21, 34, F - 8, 0.4);
  // عملات ذهبية تتساقط وتدور
  const [ck] = img(m, "coin"); const R = rng(77);
  for (let i = 0; i < 22; i++) {
    const x = 20 + R() * 360, st = 34 + Math.floor(R() * 50), v = 9 + R() * 7, spin = 0.25 + R() * 0.3, s = 0.6 + R() * 0.5;
    m.sprite(ck, 40, 40, (f) => { const t = f - st; if (t < 0) return null; const y = -30 + v * t + 0.18 * t * t; if (y > H + 30) return null; return { alpha: 1 - prog(f, F - 8, F), m: chain(T(x, y), Sc(Math.max(0.08, Math.abs(Math.cos(t * spin))) * s, s), T(-20, -20)) }; });
  }
  title(m, "title-royal", cx, 600, 40, F);
  sound(m, "royal", fps, F); done("whsto-royal", m);
}

// ═════════════ WHSTO LEGEND ═════════════
{
  const fps = 24, F = 148, W = 400, H = 700, cx = 200, cy = 320; const m = new Movie2({ width: W, height: H, fps, frames: F });
  const [vx] = img(m, "vortex"); m.sprite(vx, 520, 520, (f) => ({ alpha: fadeIO(f, 0, 24, F, 14) * 0.9, m: place(520, 520, cx, cy, lerp(0.2, 1.15, ease.outCubic(prog(f, 0, 40))) + 0.03 * Math.sin(f * 0.2), -f * 0.06) }));
  const [rv] = img(m, "rays-violet"); m.sprite(rv, 512, 512, (f) => ({ alpha: fadeIO(f, 60, 14, F, 14) * 0.8, m: place(512, 512, cx, cy, 1.25, f * 0.01) }));
  const [rg] = img(m, "rays-gold"); m.sprite(rg, 512, 512, (f) => ({ alpha: fadeIO(f, 66, 14, F, 14) * 0.7, m: place(512, 512, cx, cy, 1.0, -f * 0.014) }));
  // برق متقطع حول المركز قبل الظهور
  const R = rng(31);
  for (let i = 0; i < 10; i++) {
    const [bk] = img(m, `bolt-${i % 4}`), at = 8 + Math.floor(R() * 52), ang = (R() - 0.5) * 2.4 + (R() < 0.5 ? 0 : Math.PI), x = cx + (R() - 0.5) * 120;
    m.sprite(bk, 60, 260, (f) => { const p = (f - at) / 6; if (p < 0 || p > 1) return null; return { alpha: p < 0.5 ? 1 : (1 - p) * 2, m: chain(T(x, cy), Rot(ang), Sc(1, 0.9 + R() * 0), T(-30, -260)) }; });
  }
  // الأجنحة: ريش يتفتح من الكتفين ثم يرفرف
  const wingOpen = (f) => ease.outBack(prog(f, 44, 74), 1.2), flap = (f) => (f > 74 ? 0.07 * Math.sin((f - 74) * 0.16) : 0);
  const [fa] = img(m, "feather-a"), [fb] = img(m, "feather-b");
  const wing = (side) => {
    const px = cx + side * 70, py = cy + 10;
    const rows = [[fa, 34, 170, 10, -0.05, 1.7, 1.75], [fb, 30, 120, 9, 0.2, 1.55, 1.45]];
    for (const [k, w, h, n, a0, a1, sc] of rows) for (let i = 0; i < n; i++) {
      const target = side * (a0 + (a1 - a0) * (i / (n - 1))) - side * 0.15, folded = side * 2.7;
      m.sprite(k, w, h, (f) => { const o = wingOpen(f); if (f < 40) return null; const ang = lerp(folded, target, o) - side * flap(f) * (1 + i * 0.1); return { alpha: Math.min(1, prog(f, 40, 50)) * (1 - prog(f, F - 12, F)), m: chain(T(px, py), Rot(ang), Sc(sc * (0.92 + 0.08 * (i / n)), sc * lerp(0.4, 1, o)), T(-w / 2, -h)) }; });
    }
  };
  wing(-1); wing(1);
  const [gv] = img(m, "glow-pink"); m.sprite(gv, 256, 256, (f) => ({ alpha: fadeIO(f, 30, 20, F, 14), m: place(256, 256, cx, cy, 1.4 + 0.15 * Math.sin(f * 0.2)) }));
  // الميدالية: تدور ثلاثياً (وجه/ظهر/حافة) ثم تستقر
  const yawAt = (f) => (f < 70 ? (1 - ease.outCubic(prog(f, 20, 70))) * Math.PI * 5 + Math.PI / 2 * (f < 20 ? 1 : 0) : 0.35 * Math.sin((f - 70) * 0.06));
  const medS = (f) => (f < 20 ? 0 : lerp(0.3, 1, ease.outBack(prog(f, 20, 44)))) * (f > F - 12 ? 1 + prog(f, F - 12, F) * 0.3 : 1);
  const [mf] = img(m, "medal-front"), [mb] = img(m, "medal-back"), [me] = img(m, "medal-edge");
  const thick = 16;
  m.sprite(me, 24, 200, (f) => { const s = medS(f); if (!s) return null; const y = yawAt(f), sn = Math.sin(y), c = Math.cos(y); const ew = Math.abs(sn) * thick * s; if (ew < 0.5) return null; const sg = Math.sign(sn * c) || 1; return { alpha: 1 - prog(f, F - 12, F), m: chain(T(cx - sg * (110 * Math.abs(c) * s), cy), Sc(ew / 24, s * 1.0), T(-12, -100)) }; });
  for (const [k, back] of [[mf, false], [mb, true]]) m.sprite(k, 220, 220, (f) => { const s = medS(f); if (!s) return null; const c = Math.cos(yawAt(f)); if ((c < 0) !== back || Math.abs(c) < 0.02) return null; return { alpha: 1 - prog(f, F - 12, F), m: chain(T(cx, cy), Sc(Math.abs(c) * s, s), T(-110, -110)) }; });
  shock(m, img(m, "ring-pink")[0], cx, cy, 70, 22, 3.2);
  shock(m, img(m, "ring-gold")[0], cx, cy, 76, 22, 2.6);
  burst(m, img(m, "dot-gold")[0], 24, cx, cy, 36, 13, 70, 34, 300, 0.8, 120);
  burst(m, img(m, "dot-pink")[0], 24, cx, cy, 28, 17, 72, 30, 260, 0.7, 80);
  twinkles(m, img(m, "spark-gold")[0], 64, cx, cy, 190, 260, 22, 41, 70, F - 8, 0.55);
  twinkles(m, img(m, "spark-violet")[0], 64, cx, cy, 190, 260, 14, 43, 74, F - 8, 0.5);
  title(m, "title-legend", cx, 590, 80, F);
  sound(m, "legend", fps, F); done("whsto-legend", m);
}

// ═════════════ هدايا متحركة من الصور المرفوعة ═════════════
const SHOW = [
  ["gft-0020-golden-phoenix", "red", "gold", "chime_b"], ["gft-0021-dream-castle", "violet", "pink", "chime_a"], ["gft-0022-ice-lotus", "blue", "teal", "chime_c"],
  ["gft-0023-kirin-foal", "red", "gold", "chime_b"], ["gft-0024-prism-butterfly", "pink", "blue", "chime_a"], ["gft-0025-cosmic-whale", "violet", "gold", "chime_c"], ["gft-0033-eclipse-crest", "gold", "violet", "chime_b"],
];
for (const [name, c1, c2, snd] of SHOW) {
  const fps = 24, F = 76, W = 400, H = 500, cx = 200, cy = 240; const m = new Movie2({ width: W, height: H, fps, frames: F });
  const [r1] = img(m, `rays-${c1}`); m.sprite(r1, 512, 512, (f) => ({ alpha: fadeIO(f, 6, 14, F, 12) * 0.7, m: place(512, 512, cx, cy, 0.85, f * 0.02) }));
  const [g1] = img(m, `glow-${c1}`); m.sprite(g1, 256, 256, (f) => ({ alpha: fadeIO(f, 0, 12, F, 12), m: place(256, 256, cx, cy, 1.4 + 0.1 * Math.sin(f * 0.25)) }));
  shock(m, img(m, `ring-${c2}`)[0], cx, cy, 10, 18, 2.0);
  const [k, w, h] = img(m, "src-" + name);
  const fl = name.includes("kirin") || name.includes("whale") || name.includes("butterfly");
  m.sprite(k, w, h, (f) => {
    const p = prog(f, 0, 18), s = f < 18 ? lerp(0.25, 1, ease.outBack(p)) : 1 + 0.025 * Math.sin((f - 18) * 0.2), ex = prog(f, F - 12, F);
    const dy = fl ? 10 * Math.sin(f * 0.18) : 4 * Math.sin(f * 0.15), rot = f < 18 ? (1 - ease.outCubic(p)) * -0.35 : (fl ? 0.04 * Math.sin(f * 0.18) : 0);
    return { alpha: Math.min(1, p * 2) * (1 - ex), m: place(w, h, cx, cy + dy - ex * 30, s * (1 + ex * 0.25), rot) };
  });
  burst(m, img(m, `dot-${c2}`)[0], 24, cx, cy, 22, name.length, 10, 26, 190, 0.7);
  twinkles(m, img(m, `spark-${c2}`)[0], 64, cx, cy, 150, 150, 14, name.length * 3, 12, F - 6, 0.5);
  twinkles(m, img(m, "spark-gold")[0], 64, cx, cy, 160, 160, 8, name.length * 7, 16, F - 6, 0.4);
  sound(m, snd, fps, F); done(name, m);
}
// قصر النار والجليد: مشهد ملء الشاشة بدفع كاميرا وجمر وثلج يتصاعد
{
  const fps = 24, F = 120, W = 400, H = 712, name = "gft-0032-fire-ice-palace"; const m = new Movie2({ width: W, height: H, fps, frames: F });
  const [k, w, h] = img(m, "src-" + name);
  m.sprite(k, w, h, (f) => ({ alpha: fadeIO(f, 0, 18, F, 16), m: place(w, h, W / 2, H / 2, 1.0 + 0.08 * ease.inOut(f / F)) }));
  const [gr] = img(m, "glow-red"), [gb] = img(m, "glow-blue");
  m.sprite(gr, 256, 256, (f) => ({ alpha: fadeIO(f, 6, 18, F, 16) * (0.45 + 0.25 * Math.sin(f * 0.5) * Math.sin(f * 0.23)), m: place(256, 256, 60, 420, 1.3) }));
  m.sprite(gb, 256, 256, (f) => ({ alpha: fadeIO(f, 6, 18, F, 16) * (0.4 + 0.2 * Math.sin(f * 0.21)), m: place(256, 256, 340, 400, 1.3) }));
  const [gg] = img(m, "glow-teal"); m.sprite(gg, 256, 256, (f) => ({ alpha: fadeIO(f, 10, 20, F, 16) * (0.5 + 0.3 * Math.sin(f * 0.15)), m: place(256, 256, 200, 250, 0.7) }));
  const [dr] = img(m, "dot-red"), [db] = img(m, "dot-blue"); const R = rng(99);
  for (let i = 0; i < 40; i++) {
    const fire = i % 2 === 0, x0 = fire ? 10 + R() * 120 : 280 + R() * 110, st = Math.floor(R() * (F - 30)), len = 30 + Math.floor(R() * 30), s = 0.4 + R() * 0.6, drift = (R() - 0.5) * 40;
    m.sprite(fire ? dr : db, 24, 24, (f) => { const p = (f - st) / len; if (p < 0 || p > 1) return null; return { alpha: Math.sin(p * Math.PI) * fadeIO(f, 0, 18, F, 16), m: place(24, 24, x0 + drift * p, 640 - p * 420, s) }; });
  }
  twinkles(m, img(m, "spark-blue")[0], 64, 200, 260, 120, 120, 10, 5, 20, F - 10, 0.45);
  sound(m, "chime_c", fps, F); done(name, m);
}
