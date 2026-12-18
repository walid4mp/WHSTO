import { decodeSvga } from "/home/user/WHSTO/packages/svga/src/index.ts";
// يرسم إطارات مختارة من ملف SVGA على لوحة واحدة للمعاينة
(window as any).sheet = async (b64: string, picks: number[], cell: number) => {
  const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)); const mv = decodeSvga(bin);
  const imgs: Record<string, ImageBitmap> = {};
  const audio = new Set(mv.audios.map((a) => a.key));
  for (const [k, v] of Object.entries(mv.images)) if (!audio.has(k)) imgs[k] = await createImageBitmap(new Blob([v as BlobPart], { type: "image/png" }));
  const k = cell / Math.max(mv.width, mv.height); const cw = mv.width * k, ch = mv.height * k;
  const c = document.createElement("canvas"); c.width = cw * picks.length; c.height = ch; const x = c.getContext("2d")!;
  x.fillStyle = "#120a24"; x.fillRect(0, 0, c.width, c.height);
  picks.forEach((p, i) => {
    const f = Math.min(mv.frames - 1, Math.round(p * (mv.frames - 1)));
    for (const s of mv.sprites) { const fr = s.frames[f]; const im = imgs[s.imageKey]; if (!fr || !im) continue;
      x.save(); x.setTransform(k, 0, 0, k, i * cw, 0); x.transform(...fr.m); x.globalAlpha = fr.alpha; x.drawImage(im, fr.x, fr.y, fr.w, fr.h); x.restore(); }
  });
  return c.toDataURL("image/png");
};
