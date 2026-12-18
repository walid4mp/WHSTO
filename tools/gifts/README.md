# أدوات توليد الهدايا السينمائية

تُنتج ملفات SVGA 2.0 في `apps/api/static/gifts/fx` وأيقوناتها في `apps/api/static/gifts/icons`.

- `synth.py`: يولّد الأصوات الأصلية (numpy + ffmpeg/libmp3lame) في `snd/`.
- `art-gen.cjs` + `art.js` + `render.cjs`: يرسم الطبقات (تاج ثلاثي الأبعاد، مجرة، ميدالية، أجنحة…) عبر Playwright/Canvas في `art/`.
- `build.cjs` + `svgalib.cjs` + `svga.proto`: يركّب الحركة إطاراً بإطار ويكتب ملفات `.svga` في `out/`.
- `inspect.cjs`, `extract.cjs`, `sheet.ts`: فحص الملفات واستخراج الإطارات ولوحات المعاينة.

المجلدات `src/` (صور PNG المصدر من voltkit) و`art/` و`snd/` و`out/` تُنشأ محلياً ولا تُرفع.
ملفات voltkit الأصلية نُسخت كما هي دون تعديل؛ ترخيصها التجاري غير مؤكد، لذا تُزرع معطّلة.

```bash
npm install && python3 synth.py && node art-gen.cjs && node build.cjs
```
