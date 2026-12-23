/**
 * هندسة لوحة اللودو (شبكة 15×15) — نسخة مطابقة في التطبيق (apps/mobile/src/lib/ludo-geom.ts).
 * المسار المشترك 52 خانة يبدأ من خانة بداية اللون 0 ويدور مع عقارب الساعة؛ بداية اللون k عند 13k.
 * التقدّم كما في محرك الخادم: ‎-1 القاعدة، 0..50 المسار، 51..55 ممر البيت، 56 البيت.
 */
export type RC = [number, number];
const seg = (r0: number, c0: number, dr: number, dc: number, n: number): RC[] => Array.from({ length: n }, (_, i) => [r0 + dr * i, c0 + dc * i]);
export const TRACK: RC[] = [
  ...seg(6, 1, 0, 1, 5), ...seg(5, 6, -1, 0, 6), [0, 7], ...seg(0, 8, 1, 0, 6),
  ...seg(6, 9, 0, 1, 6), [7, 14], ...seg(8, 14, 0, -1, 6), ...seg(9, 8, 1, 0, 6),
  [14, 7], ...seg(14, 6, 0, -1, 1), ...seg(13, 6, -1, 0, 5), ...seg(8, 5, 0, -1, 6), [7, 0], [6, 0],
];
export const SAFE = [0, 8, 13, 21, 26, 34, 39, 47];
/** ممر البيت لكل لون (5 خانات) */
export const LANES: RC[][] = [seg(7, 1, 0, 1, 5), seg(1, 7, 1, 0, 5), seg(7, 13, 0, -1, 5), seg(13, 7, -1, 0, 5)];
/** زاوية القاعدة (الصف والعمود الأعلى-يساراً لمربع 6×6) */
export const YARDS: RC[] = [[0, 0], [0, 9], [9, 9], [9, 0]];
/** مكان القطع التي وصلت البيت (المثلث الملوّن في الوسط) */
const HOME_SPOT: RC[] = [[7, 6.1], [6.1, 7], [7, 7.9], [7.9, 7]];
const YARD_SPOT: RC[] = [[1.75, 1.75], [1.75, 4.25], [4.25, 1.75], [4.25, 4.25]];

/** مركز الخانة (بإحداثيات الشبكة، والمركز = +0.5) لقطعة لون معيّن */
export function spot(color: number, p: number, token: number): RC {
  if (p < 0) { const [r, c] = YARDS[color]; const [dr, dc] = YARD_SPOT[token]; return [r + dr, c + dc]; }
  if (p >= 56) { const [r, c] = HOME_SPOT[color]; return [r + 0.5, c + 0.5]; }
  const [r, c] = p <= 50 ? TRACK[(color * 13 + p) % 52] : LANES[color][p - 51];
  return [r + 0.5, c + 0.5];
}
/** تدوير الإحداثيات k مرة باتجاه عقارب الساعة حول مركز اللوحة (حتى يكون لون اللاعب أسفل اليسار) */
export const rot = ([r, c]: RC, k: number): RC => { let a: RC = [r, c]; for (let i = 0; i < ((k % 4) + 4) % 4; i++) a = [a[1], 15 - a[0]]; return a; };
/** ألوان WHSTO للمقاعد: بنفسجي، أزرق، ذهبي، فيروزي */
export const LUDO_COLORS = [
  { main: "#8B3DFF", light: "#C9A8FF", dark: "#4B1FA6" },
  { main: "#1E8BFF", light: "#A8D2FF", dark: "#0B4F9E" },
  { main: "#E5B23A", light: "#F6DE96", dark: "#8C6420" },
  { main: "#15BFA0", light: "#9BEBDC", dark: "#0A6E5C" },
];
