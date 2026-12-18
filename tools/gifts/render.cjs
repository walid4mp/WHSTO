// يفتح المتصفح ويحمّل art.js ويعيد دالة لاستدعاء الرسومات كـ Buffer
const { chromium } = require("playwright"); const fs = require("fs");
module.exports = async function open() {
  const b = await chromium.launch(); const p = await b.newPage();
  await p.setContent("<html><body></body></html>"); await p.addScriptTag({ content: fs.readFileSync(__dirname + "/art.js", "utf8") });
  const art = async (name, ...args) => { const d = await p.evaluate(([n, a]) => window.ART[n](...a), [name, args]); return Buffer.from(d.split(",")[1], "base64"); };
  return { art, close: () => b.close(), page: p };
};
if (require.main === module) (async () => {
  const { art, close } = await module.exports(); const o = "../preview"; fs.mkdirSync(o, { recursive: true });
  fs.writeFileSync(o + "/crown0.png", await art("crown", 320, 0)); fs.writeFileSync(o + "/crown40.png", await art("crown", 320, 40));
  fs.writeFileSync(o + "/medal.png", await art("medal", 300)); fs.writeFileSync(o + "/medalb.png", await art("medal", 300, true));
  fs.writeFileSync(o + "/galaxy.png", await art("galaxy", 400)); fs.writeFileSync(o + "/planet.png", await art("planet", 160, "#a78bfa", "#3b0764", true));
  fs.writeFileSync(o + "/feather.png", await art("feather", 40, 160)); fs.writeFileSync(o + "/title.png", await art("title", 400, 90, "WHSTO ROYAL", "Royal Gift"));
  await close();
})();
