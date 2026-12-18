// رسومات هدايا WHSTO الأصلية — تُرسم بـ Canvas داخل المتصفح وتُصدَّر PNG شفافة
/* global document */
const mk = (w, h) => { const c = document.createElement("canvas"); c.width = w; c.height = h; return [c, c.getContext("2d")]; };
const out = (c) => c.toDataURL("image/png");
const rnd = (seed) => { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); };
const hex = (h) => { const n = parseInt(h.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
const rgba = (h, a) => { const [r, g, b] = hex(h); return `rgba(${r},${g},${b},${a})`; };
const mix = (a, b, t) => { const A = hex(a), B = hex(b); return `rgb(${A.map((v, i) => Math.round(v + (B[i] - v) * t)).join(",")})`; };

const ART = {};

/** هالة ضوئية دائرية ناعمة */
ART.glow = (size, color, core = "#ffffff") => {
  const [c, x] = mk(size, size); const r = size / 2;
  const g = x.createRadialGradient(r, r, 0, r, r, r);
  g.addColorStop(0, rgba(core, 0.95)); g.addColorStop(0.12, rgba(color, 0.85)); g.addColorStop(0.4, rgba(color, 0.32)); g.addColorStop(0.7, rgba(color, 0.08)); g.addColorStop(1, rgba(color, 0));
  x.fillStyle = g; x.fillRect(0, 0, size, size); return out(c);
};

/** أشعة ضوء متناوبة تنطلق من المركز */
ART.rays = (size, color, n = 18, seed = 3) => {
  const [c, x] = mk(size, size); const r = size / 2, R = rnd(seed);
  x.translate(r, r); x.globalCompositeOperation = "lighter";
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2 + R() * 0.1, w = 0.03 + R() * 0.05, len = r * (0.65 + R() * 0.35);
    const g = x.createLinearGradient(0, 0, Math.cos(a) * len, Math.sin(a) * len);
    g.addColorStop(0, rgba(color, 0.55)); g.addColorStop(0.5, rgba(color, 0.18)); g.addColorStop(1, rgba(color, 0));
    x.fillStyle = g; x.beginPath(); x.moveTo(0, 0); x.arc(0, 0, len, a - w, a + w); x.closePath(); x.fill();
  }
  return out(c);
};

/** نجمة لمعان رباعية الرؤوس مع توهج */
ART.sparkle = (size, color) => {
  const [c, x] = mk(size, size); const r = size / 2; x.translate(r, r);
  const g = x.createRadialGradient(0, 0, 0, 0, 0, r * 0.6); g.addColorStop(0, rgba("#ffffff", 0.9)); g.addColorStop(0.3, rgba(color, 0.45)); g.addColorStop(1, rgba(color, 0));
  x.fillStyle = g; x.beginPath(); x.arc(0, 0, r * 0.6, 0, 7); x.fill();
  const star = (len, wid, a) => { x.save(); x.rotate(a); x.beginPath(); x.moveTo(0, -len); x.quadraticCurveTo(wid, -wid, len, 0); x.quadraticCurveTo(wid, wid, 0, len); x.quadraticCurveTo(-wid, wid, -len, 0); x.quadraticCurveTo(-wid, -wid, 0, -len); x.fill(); x.restore(); };
  x.fillStyle = "#fff"; star(r * 0.98, r * 0.09, 0); x.globalAlpha = 0.6; star(r * 0.55, r * 0.06, Math.PI / 4);
  return out(c);
};

/** جسيم صغير متوهج */
ART.dot = (size, color) => {
  const [c, x] = mk(size, size); const r = size / 2;
  const g = x.createRadialGradient(r, r, 0, r, r, r); g.addColorStop(0, "#fff"); g.addColorStop(0.35, rgba(color, 0.9)); g.addColorStop(1, rgba(color, 0));
  x.fillStyle = g; x.fillRect(0, 0, size, size); return out(c);
};

/** حلقة موجة صدمية */
ART.ring = (size, color, width = 0.06) => {
  const [c, x] = mk(size, size); const r = size / 2;
  const g = x.createRadialGradient(r, r, r * (0.9 - width * 2), r, r, r * 0.98);
  g.addColorStop(0, rgba(color, 0)); g.addColorStop(0.55, rgba(color, 0.9)); g.addColorStop(0.75, rgba("#ffffff", 0.95)); g.addColorStop(1, rgba(color, 0));
  x.fillStyle = g; x.fillRect(0, 0, size, size); return out(c);
};

/** شهاب: خط ضوئي متلاشٍ */
ART.streak = (w, h, color) => {
  const [c, x] = mk(w, h); const g = x.createLinearGradient(0, 0, w, 0);
  g.addColorStop(0, rgba(color, 0)); g.addColorStop(0.85, rgba(color, 0.8)); g.addColorStop(1, "#fff");
  x.fillStyle = g; x.beginPath(); x.moveTo(0, h / 2); x.lineTo(w - h / 2, 0); x.arc(w - h / 2, h / 2, h / 2, -Math.PI / 2, Math.PI / 2); x.closePath(); x.fill(); return out(c);
};

/** حقل نجوم خلفي */
ART.starfield = (w, h, seed = 7) => {
  const [c, x] = mk(w, h); const R = rnd(seed);
  for (let i = 0; i < 420; i++) {
    const px = R() * w, py = R() * h, s = Math.pow(R(), 3) * 2.4 + 0.4, col = ["#ffffff", "#e7d8ff", "#ffe7a8", "#bcd3ff"][Math.floor(R() * 4)];
    x.globalAlpha = 0.35 + R() * 0.65; x.fillStyle = col; x.beginPath(); x.arc(px, py, s, 0, 7); x.fill();
  }
  // سديم خافت
  for (const [px, py, rr, col] of [[w * 0.25, h * 0.3, w * 0.5, "#6d28d9"], [w * 0.75, h * 0.65, w * 0.55, "#be185d"], [w * 0.5, h * 0.9, w * 0.45, "#1d4ed8"]]) {
    const g = x.createRadialGradient(px, py, 0, px, py, rr); g.addColorStop(0, rgba(col, 0.22)); g.addColorStop(1, rgba(col, 0)); x.globalAlpha = 1; x.fillStyle = g; x.fillRect(0, 0, w, h);
  }
  return out(c);
};

/** قرص مجرة حلزونية (يُدار ويُمال بالمصفوفات لإحساس ثلاثي الأبعاد) */
ART.galaxy = (size, seed = 11) => {
  const [c, x] = mk(size, size); const r = size / 2, R = rnd(seed); x.translate(r, r);
  x.globalCompositeOperation = "lighter";
  const halo = x.createRadialGradient(0, 0, 0, 0, 0, r); halo.addColorStop(0, "rgba(255,236,190,0.55)"); halo.addColorStop(0.15, "rgba(200,140,255,0.35)"); halo.addColorStop(0.5, "rgba(110,40,220,0.12)"); halo.addColorStop(1, "rgba(60,0,140,0)");
  x.fillStyle = halo; x.beginPath(); x.arc(0, 0, r, 0, 7); x.fill();
  const arms = 3, cols = ["#f7d774", "#c084fc", "#f0abfc", "#93c5fd", "#ffffff"];
  for (let i = 0; i < 9000; i++) {
    const arm = i % arms, t = Math.pow(R(), 0.9), ang = t * 4.4 + (arm / arms) * Math.PI * 2, spread = (R() - 0.5) * (R() - 0.5) * 2.2;
    const rad = t * r * 0.94 + (R() - 0.5) * r * 0.07, a = ang + spread * (1.25 - t);
    const px = Math.cos(a) * rad, py = Math.sin(a) * rad;
    const col = t < 0.18 ? (R() < 0.7 ? "#ffe7a8" : "#ffffff") : cols[Math.floor(R() * cols.length)];
    const s = R() < 0.03 ? 2.2 : 0.55 + R() * 0.9;
    x.globalAlpha = (1 - t * 0.55) * (0.25 + R() * 0.6); x.fillStyle = col; x.beginPath(); x.arc(px, py, s, 0, 7); x.fill();
  }
  for (let i = 0; i < 3500; i++) { const d = Math.pow(R(), 0.6) * r * 0.9, a = R() * 7; x.globalAlpha = 0.12 + R() * 0.25; x.fillStyle = R() < 0.5 ? "#c4b5fd" : "#fde68a"; x.beginPath(); x.arc(Math.cos(a) * d, Math.sin(a) * d, 0.5 + R() * 0.6, 0, 7); x.fill(); }
  x.globalAlpha = 1;
  const core = x.createRadialGradient(0, 0, 0, 0, 0, r * 0.22); core.addColorStop(0, "rgba(255,255,255,1)"); core.addColorStop(0.3, "rgba(255,224,150,0.9)"); core.addColorStop(1, "rgba(255,180,90,0)");
  x.fillStyle = core; x.beginPath(); x.arc(0, 0, r * 0.22, 0, 7); x.fill();
  return out(c);
};

/** كوكب مظلّل (اختيارياً بحلقة) */
ART.planet = (size, a, b, ringed = false, seed = 5) => {
  const [c, x] = mk(size, size); const r = size * (ringed ? 0.3 : 0.46), cx = size / 2, R = rnd(seed);
  const drawRing = (front) => {
    x.save(); x.translate(cx, cx); x.rotate(-0.35); x.scale(1, 0.28);
    x.beginPath(); front ? x.arc(0, 0, r * 1.65, 0, Math.PI) : x.arc(0, 0, r * 1.65, Math.PI, Math.PI * 2);
    x.lineWidth = r * 0.42; const g = x.createLinearGradient(-r * 2, 0, r * 2, 0); g.addColorStop(0, "rgba(247,215,116,0.2)"); g.addColorStop(0.5, "rgba(255,240,200,0.9)"); g.addColorStop(1, "rgba(247,215,116,0.25)");
    x.strokeStyle = g; x.stroke(); x.restore();
  };
  if (ringed) drawRing(false);
  const g = x.createRadialGradient(cx - r * 0.4, cx - r * 0.45, r * 0.1, cx, cx, r);
  g.addColorStop(0, mix(a, "#ffffff", 0.55)); g.addColorStop(0.45, a); g.addColorStop(1, b);
  x.fillStyle = g; x.beginPath(); x.arc(cx, cx, r, 0, 7); x.fill();
  x.save(); x.beginPath(); x.arc(cx, cx, r, 0, 7); x.clip();
  for (let i = 0; i < 7; i++) { x.globalAlpha = 0.12 + R() * 0.12; x.fillStyle = R() < 0.5 ? "#ffffff" : b; x.fillRect(cx - r, cx - r + R() * r * 2, r * 2, r * (0.05 + R() * 0.12)); }
  x.globalAlpha = 1; const sh = x.createRadialGradient(cx + r * 0.5, cx + r * 0.5, r * 0.2, cx + r * 0.3, cx + r * 0.3, r * 1.3); sh.addColorStop(0, "rgba(0,0,0,0.55)"); sh.addColorStop(1, "rgba(0,0,0,0)");
  x.fillStyle = sh; x.fillRect(0, 0, size, size); x.restore();
  const at = x.createRadialGradient(cx, cx, r * 0.9, cx, cx, r * 1.18); at.addColorStop(0, rgba("#c4b5fd", 0.5)); at.addColorStop(1, rgba("#c4b5fd", 0));
  x.fillStyle = at; x.beginPath(); x.arc(cx, cx, r * 1.18, 0, 7); x.fill();
  if (ringed) drawRing(true);
  return out(c);
};

/** نص ذهبي فاخر بتوهج */
ART.title = (w, h, text, sub, accent = "#a855f7") => {
  const [c, x] = mk(w, h); x.textAlign = "center"; x.textBaseline = "middle";
  let fs = Math.round(h * (sub ? 0.46 : 0.62));
  x.font = `900 ${fs}px "DejaVu Sans", Arial, sans-serif`;
  const tw = x.measureText(text).width; if (tw > w * 0.9) { fs = Math.floor(fs * (w * 0.9) / tw); x.font = `900 ${fs}px "DejaVu Sans", Arial, sans-serif`; }
  const ty = sub ? h * 0.38 : h / 2;
  x.shadowColor = rgba(accent, 0.95); x.shadowBlur = h * 0.22; x.fillStyle = rgba(accent, 0.9); x.fillText(text, w / 2, ty);
  x.shadowBlur = 0; const g = x.createLinearGradient(0, ty - fs / 2, 0, ty + fs / 2);
  g.addColorStop(0, "#fff7d6"); g.addColorStop(0.45, "#f7d774"); g.addColorStop(0.55, "#c08a1e"); g.addColorStop(1, "#ffe9a3");
  x.lineWidth = Math.max(2, fs * 0.07); x.strokeStyle = "#3b1a62"; x.strokeText(text, w / 2, ty); x.fillStyle = g; x.fillText(text, w / 2, ty);
  if (sub) { x.font = `700 ${Math.round(h * 0.2)}px "DejaVu Sans", Arial, sans-serif`; x.fillStyle = "#f5e8ff"; x.shadowColor = rgba(accent, 0.9); x.shadowBlur = 12; x.fillText(sub, w / 2, h * 0.82); }
  return out(c);
};

// ───── تاج ملكي ثلاثي الأبعاد (يُرسم من زاوية دوران معيّنة) ─────
const gold = (i) => { i = Math.max(0, Math.min(1, i)); return i < 0.5 ? mix("#5a3500", "#d9a331", i * 2) : mix("#d9a331", "#fff3c4", (i - 0.5) * 2); };
const GEMS = { amethyst: ["#f3d6ff", "#a855f7", "#3b0764"], ruby: ["#ffd1dc", "#e11d48", "#4c0519"], sapphire: ["#dbeafe", "#3b82f6", "#172554"], diamond: ["#ffffff", "#dbeafe", "#64748b"], emerald: ["#d1fae5", "#10b981", "#022c22"] };
function gem(x, cx, cy, rx, ry, kind) {
  const [hi, mid, lo] = GEMS[kind]; if (rx < 0.6) return;
  x.save(); x.translate(cx, cy);
  x.fillStyle = gold(0.75); x.beginPath(); x.ellipse(0, 0, rx * 1.25, ry * 1.25, 0, 0, 7); x.fill();
  const g = x.createRadialGradient(-rx * 0.3, -ry * 0.35, 0, 0, 0, Math.max(rx, ry)); g.addColorStop(0, hi); g.addColorStop(0.45, mid); g.addColorStop(1, lo);
  x.fillStyle = g; x.beginPath(); x.ellipse(0, 0, rx, ry, 0, 0, 7); x.fill();
  x.strokeStyle = "rgba(255,255,255,0.35)"; x.lineWidth = 0.8;
  for (let k = 0; k < 6; k++) { const a = (k / 6) * Math.PI * 2; x.beginPath(); x.moveTo(0, 0); x.lineTo(Math.cos(a) * rx, Math.sin(a) * ry); x.stroke(); }
  x.fillStyle = "rgba(255,255,255,0.9)"; x.beginPath(); x.ellipse(-rx * 0.35, -ry * 0.4, rx * 0.22, ry * 0.16, -0.5, 0, 7); x.fill();
  x.restore();
}
ART.crown = (size, yawDeg) => {
  const [c, x] = mk(size, size); const yaw = (yawDeg * Math.PI) / 180, pitch = -0.38, S = size * 0.32, cx = size / 2, cy = size * 0.66;
  const proj = (X, Y, Z) => {
    let x1 = X * Math.cos(yaw) + Z * Math.sin(yaw), z1 = -X * Math.sin(yaw) + Z * Math.cos(yaw);
    let y2 = Y * Math.cos(pitch) - z1 * Math.sin(pitch), z2 = Y * Math.sin(pitch) + z1 * Math.cos(pitch);
    const p = 5 / (5 - z2); return [cx + x1 * S * p, cy + y2 * S * p, z2];
  };
  const normZ = (phi) => { const nx = Math.cos(phi), nz = Math.sin(phi); const z1 = -nx * Math.sin(yaw) + nz * Math.cos(yaw); return z1 * Math.cos(pitch); };
  const light = (phi) => { const nx = Math.cos(phi), nz = Math.sin(phi); const x1 = nx * Math.cos(yaw) + nz * Math.sin(yaw), z1 = -nx * Math.sin(yaw) + nz * Math.cos(yaw); return 0.35 + 0.45 * Math.max(0, -0.45 * x1 + 0.85 * z1) + 0.35 * Math.pow(Math.max(0, z1 * 0.9 - x1 * 0.3), 18); };
  const N = 72, H = 0.42, faces = [];
  // الحزام: أوجه رأسية حول الدائرة (داخلية وخارجية)
  for (let i = 0; i < N; i++) {
    const p0 = (i / N) * Math.PI * 2, p1 = ((i + 1) / N) * Math.PI * 2, pm = (p0 + p1) / 2;
    const q = [proj(Math.cos(p0), 0, Math.sin(p0)), proj(Math.cos(p1), 0, Math.sin(p1)), proj(Math.cos(p1), -H, Math.sin(p1)), proj(Math.cos(p0), -H, Math.sin(p0))];
    const z = (q[0][2] + q[1][2]) / 2, front = normZ(pm) > 0;
    faces.push({ z, draw: () => { x.fillStyle = front ? gold(light(pm)) : gold(0.18 + 0.15 * light(pm + Math.PI)); x.beginPath(); q.forEach(([a, b], k) => (k ? x.lineTo(a, b) : x.moveTo(a, b))); x.closePath(); x.fill(); x.strokeStyle = x.fillStyle; x.lineWidth = 1; x.stroke(); } });
  }
  // حواف ذهبية بارزة أعلى وأسفل الحزام
  for (const [Y, w] of [[0, 0.05], [-H, 0.04]]) for (let i = 0; i < N; i++) {
    const p0 = (i / N) * Math.PI * 2, p1 = ((i + 1) / N) * Math.PI * 2, pm = (p0 + p1) / 2; if (normZ(pm) <= -0.15) continue;
    const r = 1.04, q = [proj(r * Math.cos(p0), Y + w, r * Math.sin(p0)), proj(r * Math.cos(p1), Y + w, r * Math.sin(p1)), proj(r * Math.cos(p1), Y - w, r * Math.sin(p1)), proj(r * Math.cos(p0), Y - w, r * Math.sin(p0))];
    faces.push({ z: (q[0][2] + q[1][2]) / 2 + 0.02, draw: () => { x.fillStyle = gold(Math.min(1, light(pm) + 0.15)); x.beginPath(); q.forEach(([a, b], k) => (k ? x.lineTo(a, b) : x.moveTo(a, b))); x.closePath(); x.fill(); } });
  }
  // الأسنان الثمانية مع لآلئ في أطرافها
  const K = 8;
  for (let k = 0; k < K; k++) {
    const pc = (k / K) * Math.PI * 2 + Math.PI / 2, hw = Math.PI / K * 0.95, tall = k % 2 ? 0.62 : 0.85;
    const pts = [];
    for (let s = 0; s <= 10; s++) { const t = s / 10, ph = pc - hw + 2 * hw * t, hh = -H - tall * Math.pow(Math.sin(Math.PI * t), 1.6); pts.push(proj(1.0 * Math.cos(ph), hh, 1.0 * Math.sin(ph))); }
    pts.push(proj(Math.cos(pc + hw), -H, Math.sin(pc + hw))); pts.push(proj(Math.cos(pc - hw), -H, Math.sin(pc - hw)));
    const z = proj(Math.cos(pc), -H - tall / 2, Math.sin(pc))[2], front = normZ(pc) > 0;
    faces.push({ z: z + 0.01, draw: () => {
      x.fillStyle = front ? gold(light(pc) + 0.05) : gold(0.22); x.beginPath(); pts.forEach(([a, b], i) => (i ? x.lineTo(a, b) : x.moveTo(a, b))); x.closePath(); x.fill();
      x.strokeStyle = gold(0.95); x.lineWidth = 1.2; x.stroke();
      if (front) { const [gx, gy] = proj(Math.cos(pc), -H - tall * 0.42, Math.sin(pc)); const nz = Math.max(0.05, normZ(pc)); gem(x, gx, gy, S * 0.085 * nz, S * 0.11, k % 2 ? "ruby" : "amethyst"); }
    } });
    const [px, py, pz] = proj(Math.cos(pc), -H - tall - 0.08, Math.sin(pc));
    faces.push({ z: pz + 0.05, draw: () => { const r = S * 0.075; const g = x.createRadialGradient(px - r * 0.35, py - r * 0.35, 0, px, py, r); g.addColorStop(0, "#ffffff"); g.addColorStop(0.5, "#f3e8ff"); g.addColorStop(1, "#a78bfa"); x.fillStyle = g; x.beginPath(); x.arc(px, py, r, 0, 7); x.fill(); } });
  }
  // أحجار على الحزام
  for (let k = 0; k < 8; k++) {
    const pc = (k / 8) * Math.PI * 2 + Math.PI / 2 + Math.PI / 8, nz = normZ(pc); if (nz <= 0.02) continue;
    const [gx, gy, gz] = proj(1.03 * Math.cos(pc), -H / 2, 1.03 * Math.sin(pc));
    faces.push({ z: gz + 0.03, draw: () => gem(x, gx, gy, S * 0.1 * nz, S * 0.11, ["sapphire", "diamond", "emerald", "diamond"][k % 4]) });
  }
  // قبعة مخملية بنفسجية وكرة الصليب في الأعلى
  faces.push({ z: -0.2, draw: () => {
    const [ax, ay] = proj(0, -H - 0.75, 0), [l] = proj(-0.92, -H, 0), [rr] = proj(0.92, -H, 0), [, by] = proj(0, -H, 0);
    const g = x.createRadialGradient(ax - S * 0.2, ay + S * 0.2, 0, ax, by, S); g.addColorStop(0, "#c084fc"); g.addColorStop(0.5, "#6d28d9"); g.addColorStop(1, "#2e1065");
    x.fillStyle = g; x.beginPath(); x.moveTo(l, by); x.bezierCurveTo(l, ay, rr, ay, rr, by); x.closePath(); x.fill();
  } });
  const [ox, oy] = proj(0, -H - 0.92, 0);
  faces.push({ z: 0.9, draw: () => {
    const r = S * 0.13; const g = x.createRadialGradient(ox - r * 0.4, oy - r * 0.4, 0, ox, oy, r); g.addColorStop(0, "#fff3c4"); g.addColorStop(0.5, "#e0a82e"); g.addColorStop(1, "#6b4300");
    x.fillStyle = g; x.beginPath(); x.arc(ox, oy, r, 0, 7); x.fill();
    x.fillStyle = gold(0.9); x.fillRect(ox - r * 0.18, oy - r * 2.3, r * 0.36, r * 1.4); x.fillRect(ox - r * 0.6, oy - r * 1.95, r * 1.2, r * 0.34);
    gem(x, ox, oy - r * 1.78, r * 0.22, r * 0.22, "diamond");
  } });
  faces.sort((a, b) => a.z - b.z).forEach((f) => f.draw());
  return out(c);
};

// ───── ريشة جناح ذهبية بنفسجية (لأجنحة LEGEND) ─────
ART.feather = (w, h, tip = "#a855f7", base = "#f7d774") => {
  const [c, x] = mk(w, h); const g = x.createLinearGradient(0, h, 0, 0);
  g.addColorStop(0, base); g.addColorStop(0.55, "#fff7e0"); g.addColorStop(0.8, tip); g.addColorStop(1, mix(tip, "#000000", 0.35));
  x.fillStyle = g; x.beginPath(); x.moveTo(w / 2, h); x.bezierCurveTo(w * 0.02, h * 0.7, w * 0.05, h * 0.15, w / 2, 0); x.bezierCurveTo(w * 0.95, h * 0.15, w * 0.98, h * 0.7, w / 2, h); x.fill();
  x.strokeStyle = "rgba(120,70,0,0.45)"; x.lineWidth = 0.8;
  for (let i = 1; i < 18; i++) { const y = h * (i / 19); x.beginPath(); x.moveTo(w / 2, y + h * 0.04); x.lineTo(w * 0.12, y); x.moveTo(w / 2, y + h * 0.04); x.lineTo(w * 0.88, y); x.stroke(); }
  x.strokeStyle = "#fff3c4"; x.lineWidth = Math.max(1.2, w * 0.05); x.beginPath(); x.moveTo(w / 2, h); x.lineTo(w / 2, h * 0.06); x.stroke();
  return out(c);
};

// ───── ميدالية LEGEND: وجه أمامي بحرف W وظهر بشعار WHSTO ─────
ART.medal = (size, back = false) => {
  const [c, x] = mk(size, size); const r = size / 2; x.translate(r, r);
  const rim = x.createLinearGradient(-r, -r, r, r); rim.addColorStop(0, "#fff3c4"); rim.addColorStop(0.35, "#d9a331"); rim.addColorStop(0.65, "#7a4a00"); rim.addColorStop(1, "#f7d774");
  x.fillStyle = rim; x.beginPath(); x.arc(0, 0, r * 0.98, 0, 7); x.fill();
  for (let i = 0; i < 48; i++) { const a = (i / 48) * Math.PI * 2; x.fillStyle = i % 2 ? "#fff3c4" : "#8a5a00"; x.beginPath(); x.arc(Math.cos(a) * r * 0.9, Math.sin(a) * r * 0.9, r * 0.025, 0, 7); x.fill(); }
  const en = x.createRadialGradient(-r * 0.25, -r * 0.3, 0, 0, 0, r * 0.8); en.addColorStop(0, back ? "#fbcfe8" : "#e9d5ff"); en.addColorStop(0.35, back ? "#db2777" : "#9333ea"); en.addColorStop(1, back ? "#500724" : "#2e1065");
  x.fillStyle = en; x.beginPath(); x.arc(0, 0, r * 0.8, 0, 7); x.fill();
  x.strokeStyle = "#f7d774"; x.lineWidth = r * 0.035; x.beginPath(); x.arc(0, 0, r * 0.8, 0, 7); x.stroke();
  // نجوم صغيرة داخل المينا
  const R = rnd(back ? 9 : 4); for (let i = 0; i < 40; i++) { const a = R() * 7, d = Math.sqrt(R()) * r * 0.75; x.globalAlpha = 0.3 + R() * 0.6; x.fillStyle = "#fff"; x.beginPath(); x.arc(Math.cos(a) * d, Math.sin(a) * d, R() * 1.6 + 0.3, 0, 7); x.fill(); }
  x.globalAlpha = 1;
  const gg = x.createLinearGradient(0, -r * 0.5, 0, r * 0.5); gg.addColorStop(0, "#fff7d6"); gg.addColorStop(0.5, "#f2c14e"); gg.addColorStop(1, "#a86b00");
  x.shadowColor = "rgba(0,0,0,0.55)"; x.shadowBlur = r * 0.06; x.shadowOffsetY = r * 0.02; x.fillStyle = gg; x.strokeStyle = "#5a3500"; x.lineWidth = r * 0.02;
  if (!back) {
    // حرف W هندسي بخطوط عريضة
    const s = r * 0.5; x.beginPath();
    const P = [[-1, -0.7], [-0.62, -0.7], [-0.34, 0.25], [-0.1, -0.45], [0.1, -0.45], [0.34, 0.25], [0.62, -0.7], [1, -0.7], [0.5, 0.72], [0.18, 0.72], [0, 0.12], [-0.18, 0.72], [-0.5, 0.72]];
    P.forEach(([a, b], i) => (i ? x.lineTo(a * s, b * s) : x.moveTo(a * s, b * s))); x.closePath(); x.fill(); x.stroke();
  } else {
    x.textAlign = "center"; x.textBaseline = "middle"; x.font = `900 ${Math.round(r * 0.36)}px "DejaVu Sans", Arial`; x.fillText("WHSTO", 0, 0); x.strokeText("WHSTO", 0, 0);
  }
  x.shadowBlur = 0; x.shadowOffsetY = 0;
  for (let k = 0; k < 8; k++) { const a = (k / 8) * Math.PI * 2 - Math.PI / 2; gem(x, Math.cos(a) * r * 0.9, Math.sin(a) * r * 0.9, r * 0.055, r * 0.055, k % 2 ? "diamond" : "amethyst"); }
  // لمعة منحنية
  const sh = x.createLinearGradient(-r, -r, r * 0.2, r * 0.2); sh.addColorStop(0, "rgba(255,255,255,0.35)"); sh.addColorStop(0.5, "rgba(255,255,255,0)");
  x.fillStyle = sh; x.beginPath(); x.arc(0, 0, r * 0.96, 0, 7); x.fill();
  return out(c);
};
/** حافة الميدالية (تظهر عند الدوران الجانبي) */
ART.edge = (w, h) => { const [c, x] = mk(w, h); const g = x.createLinearGradient(0, 0, w, 0); g.addColorStop(0, "#6b4300"); g.addColorStop(0.5, "#ffe9a3"); g.addColorStop(1, "#6b4300"); x.fillStyle = g; x.fillRect(0, 0, w, h); x.fillStyle = "rgba(90,53,0,0.5)"; for (let y = 0; y < h; y += 4) x.fillRect(0, y, w, 1.5); return out(c); };

/** برق متعرّج */
ART.bolt = (w, h, seed, color = "#c4b5fd") => {
  const [c, x] = mk(w, h); const R = rnd(seed); const pts = [[w / 2, 0]];
  for (let i = 1; i <= 12; i++) pts.push([w / 2 + (R() - 0.5) * w * 0.8, (i / 12) * h]);
  for (const [lw, col, a] of [[w * 0.16, color, 0.25], [w * 0.07, color, 0.6], [w * 0.025, "#ffffff", 1]]) { x.globalAlpha = a; x.strokeStyle = col; x.lineWidth = lw; x.lineJoin = "round"; x.beginPath(); pts.forEach(([a1, b], i) => (i ? x.lineTo(a1, b) : x.moveTo(a1, b))); x.stroke(); }
  return out(c);
};

/** دوامة طاقة حلزونية */
ART.vortex = (size, a = "#7c3aed", b = "#f7d774") => {
  const [c, x] = mk(size, size); const r = size / 2; x.translate(r, r); x.globalCompositeOperation = "lighter";
  for (let k = 0; k < 6; k++) {
    x.beginPath(); for (let t = 0; t <= 1; t += 0.01) { const ang = t * 5 + (k / 6) * Math.PI * 2, rad = t * r * 0.95; t ? x.lineTo(Math.cos(ang) * rad, Math.sin(ang) * rad) : x.moveTo(0, 0); }
    x.strokeStyle = rgba(k % 2 ? a : "#e879f9", 0.5); x.lineWidth = r * 0.035; x.lineCap = "round"; x.stroke();
  }
  const g = x.createRadialGradient(0, 0, 0, 0, 0, r); g.addColorStop(0, rgba("#ffffff", 0.7)); g.addColorStop(0.2, rgba(a, 0.35)); g.addColorStop(1, rgba(a, 0)); x.fillStyle = g; x.beginPath(); x.arc(0, 0, r, 0, 7); x.fill();
  return out(c);
};

/** عملة ذهبية صغيرة تتساقط */
ART.coin = (size) => { const [c, x] = mk(size, size); const r = size / 2; const g = x.createRadialGradient(r * 0.7, r * 0.7, 0, r, r, r); g.addColorStop(0, "#fff7d6"); g.addColorStop(0.6, "#e0a82e"); g.addColorStop(1, "#7a4a00"); x.fillStyle = g; x.beginPath(); x.arc(r, r, r * 0.95, 0, 7); x.fill(); x.strokeStyle = "#fff3c4"; x.lineWidth = size * 0.06; x.beginPath(); x.arc(r, r, r * 0.68, 0, 7); x.stroke(); x.fillStyle = "#8a5a00"; x.font = `900 ${Math.round(size * 0.5)}px "DejaVu Sans"`; x.textAlign = "center"; x.textBaseline = "middle"; x.fillText("W", r, r + 1); return out(c); };

/** يصغّر صورة خارجية إلى أبعاد محددة مع الحفاظ على الشفافية */
ART.fit = async (src, maxW, maxH) => {
  const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; });
  const k = Math.min(maxW / img.width, maxH / img.height, 1); const [c, x] = mk(Math.round(img.width * k), Math.round(img.height * k));
  x.imageSmoothingQuality = "high"; x.drawImage(img, 0, 0, c.width, c.height); return out(c);
};

window.ART = ART;
