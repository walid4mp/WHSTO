/**
 * أدوات الخرائط الخفيفة (بلا مكتبة): إسقاط ميركاتور لبلاطات OpenStreetMap وحساب التكبير المناسب لعدة نقاط.
 * البلاطات من خادم OSM العام مع ذكر المساهمين، ويمكن تغيير المصدر لاحقاً من مكان واحد.
 */
export const TILE_URL = (z: number, x: number, y: number) => `https://tile.openstreetmap.org/${z}/${x}/${y}.png`;
export const TILE = 256;
export type LatLng = { lat: number; lng: number };

/** موضع النقطة بالبكسل على مستوى التكبير z */
export function project(p: LatLng, z: number) {
  const s = TILE * 2 ** z;
  const lat = Math.max(-85.05112878, Math.min(85.05112878, p.lat));
  const sin = Math.sin((lat * Math.PI) / 180);
  return { x: ((p.lng + 180) / 360) * s, y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * s };
}
/** العكس: من بكسل إلى إحداثيات */
export function unproject(x: number, y: number, z: number): LatLng {
  const s = TILE * 2 ** z;
  const lng = (x / s) * 360 - 180;
  const n = Math.PI - (2 * Math.PI * y) / s;
  return { lat: (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n))), lng };
}
/** المركز والتكبير اللذان يُظهران كل النقاط داخل مساحة العرض (مع هامش) */
export function fitView(points: LatLng[], w: number, h: number, maxZ = 16, pad = 40) {
  if (!points.length) return { center: { lat: 0, lng: 0 }, z: 2 };
  if (points.length === 1) return { center: points[0], z: maxZ };
  for (let z = maxZ; z >= 2; z--) {
    const ps = points.map((p) => project(p, z));
    const xs = ps.map((p) => p.x), ys = ps.map((p) => p.y);
    if (Math.max(...xs) - Math.min(...xs) <= w - pad * 2 && Math.max(...ys) - Math.min(...ys) <= h - pad * 2) {
      return { center: unproject((Math.max(...xs) + Math.min(...xs)) / 2, (Math.max(...ys) + Math.min(...ys)) / 2, z), z };
    }
  }
  return { center: points[0], z: 2 };
}
/** البلاطات المطلوبة لتغطية مساحة العرض، مع موضع كل منها */
export function tilesFor(center: LatLng, z: number, w: number, h: number) {
  const c = project(center, z);
  const left = c.x - w / 2, top = c.y - h / 2;
  const n = 2 ** z;
  const out: Array<{ key: string; url: string; left: number; top: number }> = [];
  for (let tx = Math.floor(left / TILE); tx <= Math.floor((left + w) / TILE); tx++) {
    for (let ty = Math.floor(top / TILE); ty <= Math.floor((top + h) / TILE); ty++) {
      if (ty < 0 || ty >= n) continue;
      const wx = ((tx % n) + n) % n;
      out.push({ key: `${z}/${tx}/${ty}`, url: TILE_URL(z, wx, ty), left: tx * TILE - left, top: ty * TILE - top });
    }
  }
  return { tiles: out, toScreen: (p: LatLng) => { const q = project(p, z); return { x: q.x - left, y: q.y - top }; }, toLatLng: (x: number, y: number) => unproject(left + x, top + y, z) };
}
/** نصف قطر دائرة بالأمتار بالبكسل عند خط عرض معيّن */
export const metersToPx = (m: number, lat: number, z: number) => m / ((156543.03392 * Math.cos((lat * Math.PI) / 180)) / 2 ** z);
export const directionsUrl = (p: LatLng) => `https://www.google.com/maps/dir/?api=1&destination=${p.lat.toFixed(6)},${p.lng.toFixed(6)}`;
export const openMapUrl = (p: LatLng) => `https://www.openstreetmap.org/?mlat=${p.lat.toFixed(6)}&mlon=${p.lng.toFixed(6)}#map=17/${p.lat.toFixed(5)}/${p.lng.toFixed(5)}`;
/** «منذ…» مختصر */
export function ago(iso: string | null | undefined, now: number, t: (k: string, v?: Record<string, string | number>) => string) {
  if (!iso) return "";
  const m = Math.floor((now - new Date(iso).getTime()) / 60000);
  return m < 1 ? t("loc.now") : t("loc.minAgo", { n: m });
}
/** المسافة بالأمتار (هافرساين) */
export function distanceM(aLat: number, aLng: number, bLat: number, bLng: number) {
  const R = 6371000, rad = Math.PI / 180;
  const dLat = (bLat - aLat) * rad, dLng = (bLng - aLng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * rad) * Math.cos(bLat * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}
