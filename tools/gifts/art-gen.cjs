// المرحلة 1: توليد كل طبقات الرسم PNG في مجلد art/
const fs = require("fs"), path = require("path"); const open = require("./render.cjs");
const OUT = process.argv[2]; const UP = process.argv[3];
fs.mkdirSync(OUT, { recursive: true });
(async () => {
  const { art, close } = await open(); const w = async (n, buf) => fs.writeFileSync(path.join(OUT, n + ".png"), buf);
  // مشتركة
  for (const [n, c] of [["violet", "#a855f7"], ["gold", "#f7c948"], ["pink", "#ec4899"], ["blue", "#60a5fa"], ["red", "#f97316"], ["teal", "#2dd4bf"]]) {
    await w(`glow-${n}`, await art("glow", 256, c)); await w(`rays-${n}`, await art("rays", 512, c, 20, n.length));
    await w(`spark-${n}`, await art("sparkle", 64, c)); await w(`dot-${n}`, await art("dot", 24, c)); await w(`ring-${n}`, await art("ring", 256, c));
  }
  // GALAXY
  await w("starfield", await art("starfield", 400, 700)); await w("galaxy", await art("galaxy", 440));
  await w("planet-violet", await art("planet", 120, "#a78bfa", "#2e1065", true, 2)); await w("planet-gold", await art("planet", 90, "#fbbf24", "#7c2d12", false, 3)); await w("planet-blue", await art("planet", 70, "#7dd3fc", "#1e3a8a", false, 4));
  await w("streak", await art("streak", 160, 8, "#e9d5ff"));
  await w("title-galaxy", await art("title", 380, 96, "WHSTO GALAXY", "COSMIC GIFT", "#8b5cf6"));
  // ROYAL: 40 زاوية دوران للتاج
  for (let i = 0; i < 40; i++) await w(`crown-${String(i).padStart(2, "0")}`, await art("crown", 300, i * 9));
  await w("coin", await art("coin", 40)); await w("title-royal", await art("title", 380, 96, "WHSTO ROYAL", "ROYAL GIFT", "#f59e0b"));
  // LEGEND
  await w("medal-front", await art("medal", 220)); await w("medal-back", await art("medal", 220, true)); await w("medal-edge", await art("edge", 24, 200));
  await w("feather-a", await art("feather", 34, 170, "#7c3aed", "#f7d774")); await w("feather-b", await art("feather", 30, 120, "#c026d3", "#fde68a"));
  await w("vortex", await art("vortex", 520)); for (let i = 0; i < 4; i++) await w(`bolt-${i}`, await art("bolt", 60, 260, 20 + i, i % 2 ? "#f0abfc" : "#c4b5fd"));
  await w("title-legend", await art("title", 380, 104, "WHSTO LEGEND", "LEGENDARY", "#d946ef"));
  // صور الهدايا الثابتة المرفوعة → طبقة رئيسية مصغّرة
  for (const f of fs.readdirSync(UP).filter((f) => f.endsWith(".png"))) {
    const src = "data:image/png;base64," + fs.readFileSync(path.join(UP, f)).toString("base64");
    const big = f.includes("0032"); await w(`src-${f.replace(".png", "")}`, await art("fit", src, big ? 400 : 300, big ? 712 : 300));
  }
  await close(); console.log("art ok", fs.readdirSync(OUT).length);
})();
