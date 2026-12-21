/**
 * مشغّل SVGA للتطبيق (نفس مكتبة الفك @whsto/svga التي يستخدمها الموقع والخادم):
 * - يحمّل الملف مرة واحدة ويخزّنه على الجهاز، ثم يفك صوره وصوته إلى ملفات محلية،
 * - ويحسب مسبقاً لكل عنصر (sprite) مصفوفات الإزاحة/الدوران/الانحراف/المقياس/الشفافية لكل إطار،
 *   فيكتفي خيط الواجهة (Reanimated) أثناء العرض بقراءة رقم الإطار من مصفوفات جاهزة.
 */
import { decodeSvga, decompose, sniff } from "@whsto/svga";
import { API_URL, WEB_URL } from "./config";
import { store } from "./storage";
import { materialize, readCached, writeCached } from "./svgaFiles";

/** روابط أصول الهدايا: /assets ملفات ثابتة في موقع الويب، و/static و/v1 على الخادم */
export function giftAsset(u?: string | null): string | undefined {
  if (!u) return undefined;
  if (/^[a-z][a-z0-9+.-]*:/i.test(u)) return u;
  const p = u.startsWith("/") ? u : `/${u}`;
  return p.startsWith("/assets/") ? `${WEB_URL}${p}` : `${API_URL}${p}`;
}

export type PSprite = {
  uri: string; w: number; h: number; first: number; last: number;
  op: number[]; tx: number[]; ty: number[]; rot: number[]; sk: number[]; sx: number[]; sy: number[];
};
export type Prepared = { width: number; height: number; fps: number; frames: number; sprites: PSprite[]; audio: Array<{ uri: string; startFrame: number; startTime: number }>; bytes: number };

const hash = (s: string) => { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0; return (h >>> 0).toString(36); };
const MIME = { png: "image/png", jpeg: "image/jpeg", webp: "image/webp", mp3: "audio/mpeg" } as const;
const cache = new Map<string, Promise<Prepared>>();
const MAX = 6;

export function loadSvga(url: string): Promise<Prepared> {
  const abs = giftAsset(url) ?? url;
  const hit = cache.get(abs);
  if (hit) { cache.delete(abs); cache.set(abs, hit); return hit; }
  const p = (async () => {
    const id = hash(abs);
    // الروابط ثابتة المحتوى (ملفات /static ومرفوعات بأسماء فريدة)، لذا تكفي نسخة القرص إن وُجدت
    let buf = await readCached(`${id}.svga`);
    if (!buf) {
      const res = await fetch(abs);
      if (!res.ok) throw new Error(`svga_http_${res.status}`);
      buf = new Uint8Array(await res.arrayBuffer());
      await writeCached(`${id}.svga`, buf);
    }
    const m = decodeSvga(buf);
    const audioKeys = new Set(m.audios.map((a) => a.key));
    const items: Array<{ key: string; bytes: Uint8Array; mime: string }> = [];
    for (const [k, b] of Object.entries(m.images)) {
      const kind = sniff(b);
      if (kind === "unknown") continue;
      if (kind === "mp3" || audioKeys.has(k)) { if (kind === "mp3") items.push({ key: k, bytes: b, mime: MIME.mp3 }); continue; }
      items.push({ key: k, bytes: b, mime: MIME[kind] });
    }
    const uris = await materialize(id, items);
    const sprites: PSprite[] = [];
    for (const s of m.sprites) {
      const uri = uris[s.imageKey];
      if (!uri || audioKeys.has(s.imageKey)) continue;
      let first = -1, last = -1, W = 0, H = 0;
      s.frames.forEach((f, i) => { if (f && f.alpha > 0.001 && f.w > 0 && f.h > 0) { if (first < 0) first = i; last = i; W = Math.max(W, f.w); H = Math.max(H, f.h); } });
      if (first < 0) continue;
      const n = m.frames;
      const ps: PSprite = { uri, w: W, h: H, first, last, op: new Array(n).fill(0), tx: new Array(n).fill(0), ty: new Array(n).fill(0), rot: new Array(n).fill(0), sk: new Array(n).fill(0), sx: new Array(n).fill(1), sy: new Array(n).fill(1) };
      for (let i = first; i <= last; i++) {
        const f = s.frames[i];
        if (!f || f.alpha <= 0.001 || f.w <= 0 || f.h <= 0) continue;
        const [a, b, c, d, tx, ty] = f.m;
        // عرض العنصر بحجم ثابت (W×H) ثم تحويله: المصفوفة × إزاحة التخطيط × تحجيم إلى حجم الإطار
        const kx = f.w / W, ky = f.h / H;
        const r = decompose([a * kx, b * kx, c * ky, d * ky, a * f.x + c * f.y + tx, b * f.x + d * f.y + ty]);
        ps.op[i] = f.alpha; ps.tx[i] = r.tx; ps.ty[i] = r.ty; ps.rot[i] = r.rot; ps.sk[i] = r.skew; ps.sx[i] = r.sx; ps.sy[i] = r.sy;
      }
      sprites.push(ps);
    }
    const audio = m.audios.filter((a) => uris[a.key]).map((a) => ({ uri: uris[a.key], startFrame: a.startFrame, startTime: a.startTime }));
    return { width: m.width, height: m.height, fps: m.fps || 20, frames: m.frames, sprites, audio, bytes: buf.length };
  })();
  cache.set(abs, p);
  p.catch(() => cache.delete(abs));
  while (cache.size > MAX) cache.delete(cache.keys().next().value as string);
  return p;
}

/** تحميل مسبق صامت (عند فتح قائمة الهدايا أو وصول حدث) */
export const preloadSvga = (url?: string | null) => { if (url) loadSvga(url).catch(() => {}); };

/** كتم صوت الهدايا: تفضيل محفوظ على الجهاز */
let muted = false;
store.get("whsto.giftSound").then((v) => { muted = v === "off"; }).catch(() => {});
export const giftSound = {
  get muted() { return muted; },
  set(m: boolean) { muted = m; store.set("whsto.giftSound", m ? "off" : "on").catch(() => {}); },
};
