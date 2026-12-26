/**
 * الهوية والاكتشاف: مكتبة صور WHSTO، الدول، وتحديد دولة التسجيل.
 * لا يُخزَّن موقع دقيق: الدولة فقط (رمز ISO من حرفين).
 */
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { FastifyRequest } from "fastify";
import { and, eq, sql } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { config } from "../config.js";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
const A = schema.avatarAssets;

export const GENDERS = ["male", "female", "unspecified"] as const;
export type Gender = (typeof GENDERS)[number];
export const ACCOUNT_STATES = ["closed", "deleted", "banned", "disabled", "private", "blocked", "review", "suspended", "locked", "restricted", "session_expired", "access_denied"] as const;
export type AccountState = (typeof ACCOUNT_STATES)[number];

const ISO = ("AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS XK YE YT ZA ZM ZW").split(" ");
export const COUNTRY_CODES = new Set(ISO);
export const isCountry = (c: unknown): c is string => typeof c === "string" && COUNTRY_CODES.has(c.toUpperCase());

/** مناطق جغرافية تقريبية لمستوى «الدول القريبة» في الانتشار والاقتراحات */
const REGIONS: Record<string, string> = {};
for (const [region, codes] of Object.entries({
  maghreb: "DZ MA TN LY MR EH",
  mashriq: "EG SD JO LB SY PS IQ IL",
  gulf: "SA AE KW QA BH OM YE",
  west_europe: "FR BE NL LU DE AT CH IT ES PT GB IE MC AD LI SM VA MT GR CY DK SE NO FI IS FO GL AX GI IM JE GG",
  east_europe: "PL CZ SK HU RO BG RS HR SI BA ME MK AL XK MD UA BY LT LV EE RU",
  caucasus_turkey: "TR GE AM AZ IR",
  central_asia: "KZ UZ TM KG TJ AF MN",
  south_asia: "IN PK BD LK NP BT MV",
  east_asia: "CN JP KR KP TW HK MO",
  southeast_asia: "TH VN LA KH MM MY SG ID PH BN TL",
  oceania: "AU NZ PG FJ SB VU NC PF WS TO KI TV NR FM MH PW CK NU",
  north_america: "US CA MX PM BM",
  latam: "GT BZ HN SV NI CR PA CU DO HT JM PR TT BB BS AG DM GD KN LC VC CO VE EC PE BO CL AR UY PY BR GY SR GF",
  west_africa: "SN GM GW GN SL LR CI ML BF NE NG GH TG BJ CV",
  central_africa: "CM TD CF CG CD GA GQ ST AO",
  east_africa: "ET ER DJ SO KE UG TZ RW BI SS KM MG MU SC RE YT",
  southern_africa: "ZA NA BW ZW ZM MW MZ LS SZ",
})) for (const c of codes.split(" ")) REGIONS[c] = region;
export const regionOf = (c: string | null | undefined) => (c ? REGIONS[c.toUpperCase()] ?? null : null);
/** الدول العربية: لغة مشتركة تجعلها «قريبة» ثقافياً حتى عبر المناطق */
export const ARAB = new Set("DZ MA TN LY MR EG SD JO LB SY PS IQ SA AE KW QA BH OM YE SO DJ KM".split(" "));

export const flagOf = (c: string) => c.toUpperCase().replace(/./g, (ch) => String.fromCodePoint(127397 + ch.charCodeAt(0)));
const namesCache = new Map<string, Array<{ code: string; name: string; flag: string }>>();
export function countryList(locale: string) {
  const loc = ["ar", "en", "fr"].includes(locale) ? locale : "en";
  let list = namesCache.get(loc);
  if (!list) {
    const dn = new Intl.DisplayNames([loc], { type: "region" });
    list = ISO.filter((c) => !["AQ", "BV", "HM", "UM", "TF", "GS", "IO"].includes(c))
      .map((code) => ({ code, name: dn.of(code) ?? code, flag: flagOf(code) }))
      .sort((a, b) => a.name.localeCompare(b.name, loc));
    namesCache.set(loc, list);
  }
  return list;
}
export const countryName = (c: string | null | undefined, locale = "en") => (c ? countryList(locale).find((x) => x.code === c)?.name ?? c : null);

/**
 * تحديد الدولة عند التسجيل، بالترتيب: ترويسة الدولة من الشبكة/CDN (من عنوان IP)، ثم منطقة الجهاز.
 * لا نستنتج الدولة من اللغة، ولا نعيد تحديدها بعد إنشاء الحساب (السفر/VPN لا يغيّران الدولة).
 */
export function detectCountry(req: FastifyRequest, deviceRegion?: string | null): { country: string | null; source: "ip" | "device" | null } {
  for (const h of ["cf-ipcountry", "x-vercel-ip-country", "cloudfront-viewer-country", "x-country-code", "x-geo-country"]) {
    const v = req.headers[h];
    const c = (Array.isArray(v) ? v[0] : v)?.trim().toUpperCase();
    if (c && c !== "XX" && c !== "T1" && isCountry(c)) return { country: c, source: "ip" };
  }
  const d = deviceRegion?.trim().toUpperCase();
  if (d && isCountry(d)) return { country: d, source: "device" };
  return { country: null, source: null };
}

// ───────── مكتبة الصور ─────────
const STATIC_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../static");
const CAT_DIR: Record<string, string> = { m: "male", f: "female", n: "neutral" };
export const staticUrl = (rel: string) => `${config.PUBLIC_API_URL.replace(/\/$/, "")}/static/${rel}`;
export const DEFAULT_COVER_URL = () => staticUrl("covers/default.webp");

/** يزامن الصور المضمنة في المستودع مع جدول المكتبة (لا يغير حالة التفعيل التي اختارتها الإدارة) */
export async function syncBuiltinAssets() {
  const rows: Array<typeof A.$inferInsert> = [];
  for (const [dir, category] of Object.entries(CAT_DIR)) {
    const files = (await fs.readdir(path.join(STATIC_ROOT, "avatars", dir)).catch(() => [] as string[])).filter((f) => f.endsWith(".webp")).sort();
    files.forEach((f, i) => rows.push({ kind: "avatar", category, key: `builtin:avatars/${dir}/${f}`, url: staticUrl(`avatars/${dir}/${f}`), sort: i }));
  }
  for (const st of ACCOUNT_STATES) {
    const rel = `account-status/${st}.webp`;
    if (await fs.stat(path.join(STATIC_ROOT, rel)).then(() => true, () => false)) rows.push({ kind: "status", category: st, key: `builtin:${rel}`, url: staticUrl(rel), sort: 0 });
  }
  if (!rows.length) return 0;
  await db.insert(A).values(rows).onConflictDoUpdate({ target: A.key, set: { url: sql`excluded.url` } });
  return rows.length;
}

const categoriesFor = (g: string | null | undefined) => (g === "male" ? ["male"] : g === "female" ? ["female"] : ["neutral"]);

/**
 * يختار صورة افتراضية بالتساوي: الأقل استخداماً ضمن فئة الجنس، وعشوائياً بين المتساوية،
 * ويزيد عدّاد الاستخدام ذرياً حتى لا تتكرر نفس الصور بين الحسابات الجديدة.
 */
export async function pickAvatar(gender: string | null | undefined, tx?: Tx, excludeId?: string | null) {
  const q = tx ?? db;
  for (const cats of [categoriesFor(gender), ["neutral", "male", "female"]]) {
    const list = sql.join(cats.map((c) => sql`${c}`), sql`, `);
    const r = await q.execute(sql`
      UPDATE avatar_assets SET usage_count = usage_count + 1
      WHERE id = (SELECT id FROM avatar_assets WHERE kind = 'avatar' AND active AND category IN (${list})
        ${excludeId ? sql`AND id <> ${excludeId}` : sql``}
        ORDER BY usage_count, random() LIMIT 1 FOR UPDATE SKIP LOCKED)
      RETURNING id, url, category`);
    const row = r.rows[0] as { id: string; url: string; category: string } | undefined;
    if (row) return row;
  }
  return null;
}

/** صورة حالة الحساب الفعالة لكل حالة (يمكن للإدارة استبدالها) */
export async function statusAssets() {
  const rows = await db.select({ category: A.category, url: A.url, createdAt: A.createdAt, key: A.key }).from(A)
    .where(and(eq(A.kind, "status"), eq(A.active, true)));
  const out: Record<string, string> = {};
  // صورة مرفوعة من الإدارة تتقدم على المضمّنة؛ ثم الأحدث
  rows.sort((a, b) => Number(a.key.startsWith("upload:")) - Number(b.key.startsWith("upload:")) || a.createdAt.getTime() - b.createdAt.getTime());
  for (const r of rows) out[r.category] = r.url;
  return out;
}

/** إعداد عام من site_settings مع قيمة افتراضية تُدمج سطحياً */
export async function getSetting<T extends Record<string, unknown>>(key: string, fallback: T): Promise<T> {
  const [r] = await db.select().from(schema.siteSettings).where(eq(schema.siteSettings.key, key));
  return r && typeof r.value === "object" && r.value ? { ...fallback, ...(r.value as Partial<T>) } : fallback;
}

/** أوزان خوارزمية الانتشار (قابلة للتعديل من لوحة الإدارة: reco.weights) */
export const RECO_DEFAULTS = { local: 1.5, regional: 1.2, language: 1.3, newCreator: 1.25, newCreatorDays: 14 };
/** دول المنطقة نفسها (دون الدولة ذاتها)، والدول العربية قريبة من بعضها لغوياً */
export function regionCountries(c: string): string[] {
  const r = regionOf(c);
  const out = new Set<string>();
  if (r) for (const [k, v] of Object.entries(REGIONS)) if (v === r) out.add(k);
  if (ARAB.has(c)) for (const a of ARAB) out.add(a);
  out.delete(c);
  return [...out];
}

/** المحفظة في تطبيق الهاتف: web_link (زر الشحن عبر الموقع) | iap (متجر التطبيقات) | view_only (عرض الرصيد فقط) */
export const WALLET_MOBILE_DEFAULTS: { mode: "web_link" | "iap" | "view_only"; webUrl: string } = { mode: "web_link", webUrl: "https://www.whsto.com/WHSTO.SOCIAL/wallet" };
