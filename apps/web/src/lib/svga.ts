/**
 * مشغّل SVGA للويب: يفك الملف بـ @whsto/svga، يحوّل الصور إلى ImageBitmap مرة واحدة،
 * ثم يرسم كل إطار على Canvas بالمصفوفة والشفافية، ويشغّل الصوت المدمج متزامناً مع رقم الإطار.
 * الملفات تُخزَّن في ذاكرة مؤقتة صغيرة (LRU) حتى لا تُحمَّل الهدية نفسها مرتين في بث مزدحم.
 */
import { decodeSvga, sniff, type Movie } from "@whsto/svga";
import { absUrl } from "./api";
import { pub } from "./base";

/** روابط أصول الهدايا: /assets على موقع الويب نفسه، و/static و/v1 على الخادم */
export function giftAsset(u?: string | null): string | null {
  if (!u) return null;
  if (u.startsWith("/assets/")) return pub(u);
  return absUrl(u);
}

export type Loaded = { movie: Movie; bitmaps: Map<string, ImageBitmap>; audio: Array<{ url: string; startFrame: number; startTime: number }>; bytes: number };
const cache = new Map<string, Promise<Loaded>>();
const MAX = 8;

export function loadSvga(url: string): Promise<Loaded> {
  const abs = giftAsset(url) ?? url;
  const hit = cache.get(abs);
  if (hit) { cache.delete(abs); cache.set(abs, hit); return hit; }
  const p = (async () => {
    const res = await fetch(abs, { credentials: "omit" });
    if (!res.ok) throw new Error(`svga_http_${res.status}`);
    const buf = new Uint8Array(await res.arrayBuffer());
    const movie = decodeSvga(buf);
    const bitmaps = new Map<string, ImageBitmap>();
    const audio: Loaded["audio"] = [];
    const audioKeys = new Set(movie.audios.map((a) => a.key));
    await Promise.all(Object.entries(movie.images).map(async ([k, b]) => {
      const kind = sniff(b);
      if (kind === "mp3" || audioKeys.has(k)) return;
      if (kind === "unknown") return;
      const blob = new Blob([b as BlobPart], { type: `image/${kind}` });
      bitmaps.set(k, await createImageBitmap(blob));
    }));
    for (const a of movie.audios) {
      const b = movie.images[a.key];
      if (!b) continue;
      audio.push({ url: URL.createObjectURL(new Blob([b as BlobPart], { type: "audio/mpeg" })), startFrame: a.startFrame, startTime: a.startTime });
    }
    return { movie, bitmaps, audio, bytes: buf.length };
  })();
  cache.set(abs, p);
  p.catch(() => cache.delete(abs));
  while (cache.size > MAX) {
    const [k, old] = cache.entries().next().value as [string, Promise<Loaded>];
    cache.delete(k);
    old.then((l) => { l.bitmaps.forEach((b) => b.close()); l.audio.forEach((a) => URL.revokeObjectURL(a.url)); }).catch(() => {});
  }
  return p;
}

/** تحميل مسبق صامت (عند فتح قائمة الهدايا أو وصول حدث) */
export const preloadSvga = (url?: string | null) => { if (url) loadSvga(url).catch(() => {}); };

let muted = typeof localStorage !== "undefined" && localStorage.getItem("whsto.giftSound") === "off";
export const giftSound = {
  get muted() { return muted; },
  set(v: boolean) { muted = v; try { localStorage.setItem("whsto.giftSound", v ? "off" : "on"); } catch { /* */ } },
};

export type PlayOpts = { loop?: boolean; sound?: boolean; onEnd?: () => void; fit?: "contain" | "cover" };

/**
 * يشغّل الحركة على Canvas. يعيد دالة إيقاف.
 * التوقيت مبني على الساعة الفعلية (لا على عدد الإطارات المرسومة) فتبقى الحركة والصوت متزامنين على الأجهزة البطيئة.
 */
export function playSvga(canvas: HTMLCanvasElement, l: Loaded, o: PlayOpts = {}): () => void {
  const { movie } = l;
  const ctx = canvas.getContext("2d");
  if (!ctx) { o.onEnd?.(); return () => {}; }
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const cw = canvas.clientWidth || movie.width, ch = canvas.clientHeight || movie.height;
  canvas.width = Math.round(cw * dpr); canvas.height = Math.round(ch * dpr);
  const s = (o.fit === "cover" ? Math.max : Math.min)(canvas.width / movie.width, canvas.height / movie.height);
  const ox = (canvas.width - movie.width * s) / 2, oy = (canvas.height - movie.height * s) / 2;
  const sounds: HTMLAudioElement[] = [];
  const started = new Set<number>();
  let raf = 0, stopped = false, last = -1;
  const t0 = performance.now();
  const dur = (movie.frames / movie.fps) * 1000;
  const draw = (f: number) => {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    for (const sp of movie.sprites) {
      const fr = sp.frames[f];
      if (!fr || fr.alpha <= 0) continue;
      const img = l.bitmaps.get(sp.imageKey);
      if (!img) continue;
      ctx.globalAlpha = fr.alpha;
      ctx.setTransform(s, 0, 0, s, ox, oy);
      ctx.transform(fr.m[0], fr.m[1], fr.m[2], fr.m[3], fr.m[4], fr.m[5]);
      ctx.drawImage(img, fr.x, fr.y, fr.w, fr.h);
    }
    ctx.globalAlpha = 1;
  };
  const tick = (now: number) => {
    if (stopped) return;
    let el = now - t0;
    if (el >= dur) {
      if (!o.loop) { draw(movie.frames - 1); stop(); o.onEnd?.(); return; }
      el %= dur;
    }
    const f = Math.min(movie.frames - 1, Math.floor((el / 1000) * movie.fps));
    if (f !== last) {
      if (f < last) started.clear();
      last = f; draw(f);
      if (o.sound !== false && !muted) l.audio.forEach((a, i) => {
        if (started.has(i) || f < a.startFrame) return;
        started.add(i);
        const au = new Audio(a.url);
        au.currentTime = (a.startTime || 0) / 1000 + Math.max(0, (f - a.startFrame) / movie.fps);
        au.volume = 0.9;
        au.play().catch(() => { /* المتصفح يمنع الصوت قبل أول تفاعل */ });
        sounds.push(au);
      });
    }
    raf = requestAnimationFrame(tick);
  };
  const stop = () => {
    if (stopped) return;
    stopped = true; cancelAnimationFrame(raf);
    sounds.forEach((a) => { a.pause(); a.src = ""; });
  };
  raf = requestAnimationFrame(tick);
  return stop;
}
