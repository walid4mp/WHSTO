/**
 * أسئلة مولَّدة من جداول بيانات ثابتة (لا من نصوص حرة): كل إجابة صحيحة مأخوذة من الجدول نفسه، والخيارات الخاطئة
 * من القيم الأخرى في الجدول. التوليد حتمي (بذرة ثابتة لكل سؤال) فلا يتغير بين مرات التشغيل.
 */
import { createHash } from "node:crypto";
import { COUNTRIES, CONTINENTS, EnIn, enIn, frDe, frWith, type Cont, type Country } from "./geo.js";
import { ELEMENTS } from "./elements.js";
import { FALSE, TRUE, type Diff, type Raw, type T3 } from "./dsl.js";

/** مولّد أرقام عشوائية حتمي من نص */
export function rng(seed: string) {
  let h = createHash("sha256").update(seed).digest().readUInt32LE(0) || 1;
  return () => { h ^= h << 13; h >>>= 0; h ^= h >>> 17; h ^= h << 5; h >>>= 0; return h / 4294967296; };
}
const pickN = <T>(arr: T[], n: number, rand: () => number, eq: (x: T) => string): T[] => {
  const out: T[] = [], seen = new Set<string>();
  const pool = [...arr];
  while (out.length < n && pool.length) {
    const x = pool.splice(Math.floor(rand() * pool.length), 1)[0];
    if (seen.has(eq(x))) continue;
    seen.add(eq(x)); out.push(x);
  }
  return out;
};
const L = (t: T3) => ({ ar: t[0], en: t[1], fr: t[2] });
const tierDiff = (t: 1 | 2 | 3): Diff => (t === 1 ? "easy" : t === 2 ? "medium" : "hard");
const mcq = (key: string, cat: string, d: Diff, q: T3, ok: T3, wrong: T3[]): Raw => ({ key, cat, type: "mcq", d, q: L(q), a: [ok, ...wrong].map(L), c: 0 });
const tfq = (key: string, cat: string, d: Diff, q: T3, truth: boolean): Raw => ({ key, cat, type: "tf", d, q: L(q), a: [TRUE, FALSE].map(L), c: truth ? 0 : 1 });
const t3 = (x: string | number): T3 => [String(x), String(x), String(x)];

/** خيارات خاطئة من القارة نفسها أولاً (أصعب وأكثر إقناعاً)، ثم من غيرها */
function others(x: Country, n: number, rand: () => number, val: (c: Country) => T3 | undefined) {
  const okKey = val(x)!.join("|");
  const same = COUNTRIES.filter((c) => c !== x && c.cont === x.cont && val(c) && val(c)!.join("|") !== okKey);
  const rest = COUNTRIES.filter((c) => c !== x && c.cont !== x.cont && val(c) && val(c)!.join("|") !== okKey);
  const fromSame = pickN(same, Math.min(2, same.length), rand, (c) => val(c)!.join("|"));
  const used = new Set(fromSame.map((c) => val(c)!.join("|")));
  const fromRest = pickN(rest.filter((c) => !used.has(val(c)!.join("|"))), n - fromSame.length, rand, (c) => val(c)!.join("|"));
  return [...fromSame, ...fromRest].map((c) => val(c)!);
}

function geography(): Raw[] {
  const out: Raw[] = [];
  for (const x of COUNTRIES) {
    const rand = rng(`geo:${x.k}`);
    const d = tierDiff(x.tier);
    out.push(mcq(`cap:${x.k}`, "capitals", d, [`ما عاصمة ${x.ar}؟`, `What is the capital of ${enIn(x)}?`, `Quelle est la capitale ${frDe(x)} ?`], x.cap, others(x, 3, rand, (c) => c.cap)));
    if (![0, 1, 2].some((i) => x.cap[i].includes([x.ar, x.en, x.fr][i]))) out.push(mcq(`capof:${x.k}`, "capitals", d, [`${x.cap[0]} هي عاصمة أي دولة؟`, `${x.cap[1]} is the capital of which country?`, `${x.cap[2]} est la capitale de quel pays ?`], [x.ar, x.en, x.fr], others(x, 3, rand, (c) => [c.ar, c.en, c.fr])));
    out.push(tfq(`captf1:${x.k}`, "capitals", d, [`${x.cap[0]} هي عاصمة ${x.ar}.`, `${x.cap[1]} is the capital of ${enIn(x)}.`, `${x.cap[2]} est la capitale ${frDe(x)}.`], true));
    const wrong = others(x, 1, rand, (c) => c.cap)[0];
    out.push(tfq(`captf0:${x.k}`, "capitals", d === "easy" ? "easy" : "medium", [`${wrong[0]} هي عاصمة ${x.ar}.`, `${wrong[1]} is the capital of ${enIn(x)}.`, `${wrong[2]} est la capitale ${frDe(x)}.`], false));
    if (x.cont) {
      const wrongC = pickN((Object.keys(CONTINENTS) as Cont[]).filter((k) => k !== x.cont), 3, rand, (k) => k).map((k) => CONTINENTS[k]);
      out.push(mcq(`cont:${x.k}`, "continents", d, [`في أي قارة تقع ${x.ar}؟`, `On which continent is ${enIn(x)}?`, `Sur quel continent se trouve ${frWith(x)} ?`], CONTINENTS[x.cont], wrongC));
      const other = (Object.keys(CONTINENTS) as Cont[]).filter((k) => k !== x.cont)[Math.floor(rand() * 5)];
      out.push(tfq(`conttf1:${x.k}`, "continents", d, [`تقع ${x.ar} في ${CONTINENTS[x.cont][0]}.`, `${EnIn(x)} is in ${CONTINENTS[x.cont][1]}.`, `${capFirst(frWith(x))} se trouve en ${CONTINENTS[x.cont][2]}.`], true));
      out.push(mcq(`capcont:${x.k}`, "continents", d === "easy" ? "medium" : "hard", [`في أي قارة تقع مدينة ${x.cap[0]}؟`, `On which continent is the city of ${x.cap[1]}?`, `Sur quel continent se trouve la ville de ${x.cap[2]} ?`], CONTINENTS[x.cont], pickN((Object.keys(CONTINENTS) as Cont[]).filter((k) => k !== x.cont), 3, rand, (k) => k).map((k) => CONTINENTS[k])));
      out.push(tfq(`conttf:${x.k}`, "continents", d, [`تقع ${x.ar} في ${CONTINENTS[other][0]}.`, `${EnIn(x)} is in ${CONTINENTS[other][1]}.`, `${capFirst(frWith(x))} se trouve en ${CONTINENTS[other][2]}.`], false));
    }
    if (x.cur) {
      const curs = others(x, 3, rand, (c) => c.cur);
      if (curs.length === 3) {
        out.push(mcq(`cur:${x.k}`, "currencies", d, [`ما العملة الرسمية في ${x.ar}؟`, `What is the official currency of ${enIn(x)}?`, `Quelle est la monnaie officielle ${frDe(x)} ?`], x.cur, curs));
        out.push(tfq(`curtf1:${x.k}`, "currencies", d, [`العملة الرسمية في ${x.ar} هي ${x.cur[0]}.`, `The official currency of ${enIn(x)} is the ${x.cur[1]}.`, `La monnaie officielle ${frDe(x)} est : ${x.cur[2].toLowerCase()}.`], true));
        out.push(tfq(`curtf0:${x.k}`, "currencies", d === "easy" ? "easy" : "medium", [`العملة الرسمية في ${x.ar} هي ${curs[0][0]}.`, `The official currency of ${enIn(x)} is the ${curs[0][1]}.`, `La monnaie officielle ${frDe(x)} est : ${curs[0][2].toLowerCase()}.`], false));
      }
    }
  }
  // «أي هذه الدول تقع في قارة كذا؟»
  for (const k of Object.keys(CONTINENTS) as Cont[]) {
    const inside = COUNTRIES.filter((c) => c.cont === k), outside = COUNTRIES.filter((c) => c.cont && c.cont !== k);
    const rand = rng(`incont:${k}`);
    for (let i = 0; i < Math.min(12, inside.length); i++) {
      const ok = inside[Math.floor(rand() * inside.length)];
      const w = pickN(outside, 3, rand, (c) => c.k);
      const C = CONTINENTS[k];
      out.push(mcq(`incont:${k}:${ok.k}`, "continents", tierDiff(Math.max(ok.tier, ...w.map((c) => c.tier)) as 1 | 2 | 3), [`أي من هذه الدول تقع في ${C[0]}؟`, `Which of these countries is in ${C[1]}?`, `Lequel de ces pays se trouve en ${C[2]} ?`], [ok.ar, ok.en, ok.fr], w.map((c) => [c.ar, c.en, c.fr] as T3)));
    }
  }
  return dedupeKeys(out);
}
const capFirst = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
function dedupeKeys(xs: Raw[]) { const s = new Set<string>(); return xs.filter((x) => (s.has(x.key!) ? false : (s.add(x.key!), true))); }

function chemistry(): Raw[] {
  const out: Raw[] = [];
  for (const [sym, z, ar, en, fr, tier] of ELEMENTS) {
    const rand = rng(`el:${sym}`);
    const d = tierDiff(tier);
    const others = ELEMENTS.filter((e) => e[0] !== sym);
    const w = pickN(others, 3, rand, (e) => e[0]);
    out.push(mcq(`elsym:${sym}`, "chemistry", d, [`ما الرمز الكيميائي لعنصر ${ar}؟`, `What is the chemical symbol for ${en.toLowerCase()}?`, `Quel est le symbole chimique de l'élément ${fr.toLowerCase()} ?`], t3(sym), w.map((e) => t3(e[0]))));
    const w2 = pickN(others, 3, rand, (e) => e[0]);
    out.push(mcq(`elname:${sym}`, "chemistry", d, [`أي عنصر رمزه الكيميائي ${sym}؟`, `Which element has the symbol ${sym}?`, `Quel élément a pour symbole ${sym} ?`], [ar, en, fr], w2.map((e) => [e[2], e[3], e[4]] as T3)));
    // العدد الذري: خيارات قريبة من الصحيح
    const near = [...new Set([z - 2, z - 1, z + 1, z + 2, z + 3].filter((n) => n > 0 && n !== z))];
    out.push(mcq(`elz:${sym}`, "chemistry", tier === 1 ? "medium" : "hard", [`ما العدد الذري لعنصر ${ar}؟`, `What is the atomic number of ${en.toLowerCase()}?`, `Quel est le numéro atomique de l'élément ${fr.toLowerCase()} ?`], t3(z), pickN(near, 3, rand, String).map(t3)));
    const fake = w[0];
    const zw = pickN(near, 1, rand, String)[0];
    out.push(tfq(`elztf1:${sym}`, "chemistry", tier === 1 ? "medium" : "hard", [`العدد الذري لعنصر ${ar} هو ${z}.`, `The atomic number of ${en.toLowerCase()} is ${z}.`, `Le numéro atomique de l'élément ${fr.toLowerCase()} est ${z}.`], true));
    out.push(tfq(`elztf0:${sym}`, "chemistry", "hard", [`العدد الذري لعنصر ${ar} هو ${zw}.`, `The atomic number of ${en.toLowerCase()} is ${zw}.`, `Le numéro atomique de l'élément ${fr.toLowerCase()} est ${zw}.`], false));
    out.push(tfq(`eltf1:${sym}`, "chemistry", d, [`الرمز الكيميائي لعنصر ${ar} هو ${sym}.`, `The chemical symbol for ${en.toLowerCase()} is ${sym}.`, `Le symbole chimique de l'élément ${fr.toLowerCase()} est ${sym}.`], true));
    out.push(tfq(`eltf0:${sym}`, "chemistry", d, [`الرمز الكيميائي لعنصر ${ar} هو ${fake[0]}.`, `The chemical symbol for ${en.toLowerCase()} is ${fake[0]}.`, `Le symbole chimique de l'élément ${fr.toLowerCase()} est ${fake[0]}.`], false));
  }
  return out;
}

/** خيارات رقمية خاطئة قريبة ومعقولة */
function numWrong(ans: number, rand: () => number, spread: number[]): number[] {
  const cand = [...new Set(spread.map((s) => ans + s).filter((n) => n >= 0 && n !== ans))];
  return pickN(cand, 3, rand, String);
}
const fmt = (n: number) => String(n);
const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);

function arithmetic(): Raw[] {
  const out: Raw[] = [];
  // جدول الضرب
  for (let a = 2; a <= 12; a++) for (let b = a; b <= 12; b++) {
    const rand = rng(`mul:${a}x${b}`), p = a * b;
    const d: Diff = a <= 5 && b <= 10 ? "easy" : b <= 10 ? "medium" : "hard";
    out.push(mcq(`mul:${a}x${b}`, "mental_math", d, [`كم يساوي ${a} × ${b}؟`, `What is ${a} × ${b}?`, `Combien font ${a} × ${b} ?`], t3(p), numWrong(p, rand, [-a, a, -b, b, 1, -1, 10, -10]).map(t3)));
    {
      const wrongP = p + (rand() < 0.5 ? a : -b);
      out.push(tfq(`multf:${a}x${b}`, "mental_math", d, [`${a} × ${b} = ${wrongP}`, `${a} × ${b} = ${wrongP}`, `${a} × ${b} = ${wrongP}`], false));
      out.push(tfq(`multt:${a}x${b}`, "mental_math", d, [`${a} × ${b} = ${p}`, `${a} × ${b} = ${p}`, `${a} × ${b} = ${p}`], true));
    }
  }
  // الجمع والطرح والقسمة (حتمية)
  const rand = rng("arith");
  for (let i = 0; i < 60; i++) {
    const a = 12 + Math.floor(rand() * 88), b = 11 + Math.floor(rand() * 88);
    const s = a + b;
    out.push(mcq(`add:${a}+${b}`, "mental_math", s > 120 ? "medium" : "easy", [`كم يساوي ${a} + ${b}؟`, `What is ${a} + ${b}?`, `Combien font ${a} + ${b} ?`], t3(s), numWrong(s, rand, [-10, 10, -1, 1, -2, 2, 11, -9]).map(t3)));
    const [hi, lo] = a > b ? [a, b] : [b, a];
    if (hi !== lo) out.push(mcq(`sub:${hi}-${lo}`, "mental_math", hi - lo > 40 ? "medium" : "easy", [`كم يساوي ${hi} − ${lo}؟`, `What is ${hi} − ${lo}?`, `Combien font ${hi} − ${lo} ?`], t3(hi - lo), numWrong(hi - lo, rand, [-10, 10, -1, 1, 2, -2, 9, -9]).map(t3)));
  }
  for (let i = 0; i < 40; i++) {
    const q = 2 + Math.floor(rand() * 18), dv = 2 + Math.floor(rand() * 10), n = q * dv;
    out.push(mcq(`div:${n}/${dv}`, "mental_math", q > 12 ? "medium" : "easy", [`كم يساوي ${n} ÷ ${dv}؟`, `What is ${n} ÷ ${dv}?`, `Combien font ${n} ÷ ${dv} ?`], t3(q), numWrong(q, rand, [-1, 1, -2, 2, 3, -3, dv, -dv]).map(t3)));
  }
  // النسب المئوية
  for (const pct of [10, 20, 25, 50, 75]) for (const base of [40, 60, 80, 120, 200, 360, 500, 1000]) {
    const v = (pct * base) / 100;
    if (!Number.isInteger(v)) continue;
    const r2 = rng(`pct:${pct}:${base}`);
    out.push(mcq(`pct:${pct}:${base}`, "math", pct === 50 || pct === 10 ? "easy" : "medium", [`كم يساوي ${pct}% من ${base}؟`, `What is ${pct}% of ${base}?`, `Combien font ${pct} % de ${base} ?`], t3(fmt(v)), numWrong(v, r2, [v, -v / 2, v / 2, 10, -10, base / 10]).filter(Number.isInteger).slice(0, 3).map((n) => t3(fmt(n)))));
  }
  // المربعات والجذور
  for (let n = 11; n <= 25; n++) {
    const r2 = rng(`sq:${n}`);
    out.push(mcq(`sq:${n}`, "math", n <= 15 ? "medium" : "hard", [`كم يساوي ${n}²؟`, `What is ${n}²?`, `Combien vaut ${n}² ?`], t3(n * n), numWrong(n * n, r2, [n, -n, 2 * n, -2 * n, 10, -10, 1]).map(t3)));
    out.push(mcq(`sqrt:${n * n}`, "math", n <= 15 ? "medium" : "hard", [`ما الجذر التربيعي للعدد ${n * n}؟`, `What is the square root of ${n * n}?`, `Quelle est la racine carrée de ${n * n} ?`], t3(n), numWrong(n, r2, [-1, 1, -2, 2, 3, -3]).map(t3)));
  }
  for (let e = 3; e <= 12; e++) {
    const r2 = rng(`pow2:${e}`), v = 2 ** e;
    out.push(mcq(`pow2:${e}`, "math", e <= 6 ? "easy" : e <= 9 ? "medium" : "hard", [`كم يساوي 2 أُس ${e}؟`, `What is 2 to the power of ${e}?`, `Combien vaut 2 puissance ${e} ?`], t3(v), [v / 2, v * 2, v + 2 * e].filter((x) => x !== v).map(t3)));
  }
  // الأعداد الأولية
  const isPrime = (n: number) => { if (n < 2) return false; for (let i = 2; i * i <= n; i++) if (n % i === 0) return false; return true; };
  for (const n of [2, 3, 7, 9, 11, 15, 17, 21, 23, 27, 29, 31, 33, 37, 39, 41, 43, 47, 49, 51, 53, 57, 59, 61, 63, 67, 71, 77, 79, 81, 83, 87, 89, 91, 97, 99]) {
    out.push(tfq(`prime:${n}`, "math", n < 30 ? "easy" : n % 7 === 0 || n === 51 || n === 57 || n === 87 ? "hard" : "medium", [`العدد ${n} عدد أولي.`, `${n} is a prime number.`, `${n} est un nombre premier.`], isPrime(n)));
  }
  // الأرقام الرومانية
  const roman = (n: number) => { const t: Array<[number, string]> = [[1000, "M"], [900, "CM"], [500, "D"], [400, "CD"], [100, "C"], [90, "XC"], [50, "L"], [40, "XL"], [10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"]]; let s = ""; for (const [v, r2] of t) while (n >= v) { s += r2; n -= v; } return s; };
  for (const n of [4, 9, 12, 14, 19, 24, 29, 40, 44, 49, 50, 90, 99, 100, 400, 500, 900, 1000, 1999, 2024]) {
    const r2 = rng(`rom:${n}`);
    const near = numWrong(n, r2, n < 20 ? [-1, 1, 2, -2, 5] : n < 200 ? [-1, 1, 10, -10, 5] : [-100, 100, 10, -10, 1]).map(roman);
    out.push(mcq(`rom:${n}`, "math", n < 20 ? "easy" : n < 500 ? "medium" : "hard", [`ما العدد ${n} بالأرقام الرومانية؟`, `What is ${n} in Roman numerals?`, `Comment s'écrit ${n} en chiffres romains ?`], t3(roman(n)), near.map(t3)));
    out.push(mcq(`romv:${n}`, "math", n < 20 ? "easy" : n < 500 ? "medium" : "hard", [`ما قيمة العدد الروماني ${roman(n)}؟`, `What is the value of the Roman numeral ${roman(n)}?`, `Quelle est la valeur du nombre romain ${roman(n)} ?`], t3(n), numWrong(n, r2, n < 20 ? [-1, 1, 2, -2, 5] : [-1, 1, 10, -10, 5]).map(t3)));
  }
  // ضرب أعداد من رقمين في رقم واحد
  for (let a = 13; a <= 20; a++) for (let b = 3; b <= 9; b++) {
    const r2 = rng(`mul2:${a}x${b}`), p = a * b;
    out.push(mcq(`mul2:${a}x${b}`, "mental_math", "hard", [`كم يساوي ${a} × ${b}؟`, `What is ${a} × ${b}?`, `Combien font ${a} × ${b} ?`], t3(p), numWrong(p, r2, [-b, b, -10, 10, 1, -1, a, -a]).map(t3)));
  }
  // أولوية العمليات
  for (let i = 0; i < 180; i++) {
    const a = 2 + Math.floor(rand() * 18), b = 2 + Math.floor(rand() * 9), c2 = 2 + Math.floor(rand() * 9);
    const v = a + b * c2, wrongOrder = (a + b) * c2;
    const w = [...new Set([wrongOrder, v + 1, v - 1, v + c2, v - b].filter((n) => n !== v && n >= 0))].slice(0, 3);
    if (w.length === 3) out.push(mcq(`ops:${a}+${b}x${c2}`, "mental_math", "medium", [`كم يساوي ${a} + ${b} × ${c2}؟`, `What is ${a} + ${b} × ${c2}?`, `Combien font ${a} + ${b} × ${c2} ?`], t3(v), w.map(t3)));
  }
  // الضعف والنصف
  for (let i = 0; i < 60; i++) {
    const n = 2 * (6 + Math.floor(rand() * 245));
    out.push(mcq(`half:${n}`, "mental_math", n > 200 ? "medium" : "easy", [`ما نصف العدد ${n}؟`, `What is half of ${n}?`, `Quelle est la moitié de ${n} ?`], t3(n / 2), numWrong(n / 2, rand, [-1, 1, 10, -10, n / 2, 2]).map(t3)));
    const m2 = 13 + Math.floor(rand() * 240);
    out.push(mcq(`double:${m2}`, "mental_math", m2 > 150 ? "medium" : "easy", [`ما ضعف العدد ${m2}؟`, `What is double ${m2}?`, `Quel est le double de ${m2} ?`], t3(2 * m2), numWrong(2 * m2, rand, [-2, 2, 10, -10, 20, -20]).map(t3)));
  }
  // أكبر عدد / أصغر عدد
  for (let i = 0; i < 40; i++) {
    const nums = pickN([...Array(900).keys()].map((k) => k + 100), 4, rand, String);
    const max = Math.max(...nums), min = Math.min(...nums);
    out.push(mcq(`max:${nums.join("-")}`, "math", "easy", ["أي هذه الأعداد هو الأكبر؟", "Which of these numbers is the largest?", "Lequel de ces nombres est le plus grand ?"], t3(max), nums.filter((n) => n !== max).map(t3)));
    out.push(mcq(`min:${nums.join("-")}`, "math", "easy", ["أي هذه الأعداد هو الأصغر؟", "Which of these numbers is the smallest?", "Lequel de ces nombres est le plus petit ?"], t3(min), nums.filter((n) => n !== min).map(t3)));
  }
  // الكسور: أكبر كسر (قيم مختلفة كلها)
  const fracs: Array<[number, number]> = [];
  for (let d2 = 2; d2 <= 10; d2++) for (let n2 = 1; n2 < d2; n2++) if (gcd(n2, d2) === 1) fracs.push([n2, d2]);
  for (let i = 0; i < 50; i++) {
    const set = pickN(fracs, 4, rand, (f) => String(f[0] / f[1]));
    const best = set.reduce((x, y) => (x[0] / x[1] >= y[0] / y[1] ? x : y));
    const fs = (f: [number, number]) => t3(`${f[0]}/${f[1]}`);
    out.push(mcq(`frac:${set.map((f) => f.join("_")).join("-")}`, "math", "hard", ["أي هذه الكسور هو الأكبر؟", "Which of these fractions is the largest?", "Laquelle de ces fractions est la plus grande ?"], fs(best), set.filter((f) => f !== best).map(fs)));
  }
  // الكسور العشرية
  for (let i = 0; i < 40; i++) {
    const a = (1 + Math.floor(rand() * 40)) / 4, b = (1 + Math.floor(rand() * 40)) / 4, s = a + b;
    const show = (n: number, lang: "ar" | "en" | "fr") => (lang === "fr" ? String(n).replace(".", ",") : String(n));
    const w = numWrong(s, rand, [-0.5, 0.5, 0.25, -0.25, 1, -1]);
    const T = (n: number): T3 => [show(n, "ar"), show(n, "en"), show(n, "fr")];
    out.push(mcq(`dec:${a}+${b}`, "mental_math", "medium", [`كم يساوي ${show(a, "ar")} + ${show(b, "ar")}؟`, `What is ${a} + ${b}?`, `Combien font ${show(a, "fr")} + ${show(b, "fr")} ?`], T(s), w.map(T)));
  }
  // تحويل الوحدات الزمنية
  for (let n = 2; n <= 12; n++) out.push(mcq(`hmin:${n}`, "units", n <= 5 ? "easy" : "medium", [`كم دقيقة في ${n} ساعات؟`, `How many minutes are in ${n} hours?`, `Combien de minutes y a-t-il dans ${n} heures ?`], t3(60 * n), [60 * n - 60, 60 * n + 60, 100 * n].map(t3)));
  for (let n = 2; n <= 10; n++) out.push(mcq(`wdays:${n}`, "units", "easy", [`كم يوماً في ${n} أسابيع؟`, `How many days are in ${n} weeks?`, `Combien de jours y a-t-il dans ${n} semaines ?`], t3(7 * n), [7 * n - 7, 7 * n + 7, 5 * n].filter((x) => x !== 7 * n).map(t3)));
  for (let n = 2; n <= 10; n++) out.push(mcq(`ymonths:${n}`, "units", "easy", [`كم شهراً في ${n} سنوات؟`, `How many months are in ${n} years?`, `Combien de mois y a-t-il dans ${n} ans ?`], t3(12 * n), [...new Set([12 * n - 12, 12 * n + 12, 10 * n, 12 * n + 2])].filter((x) => x !== 12 * n).slice(0, 3).map(t3)));
  for (let n = 2; n <= 7; n++) out.push(mcq(`dhours:${n}`, "units", "medium", [`كم ساعة في ${n} أيام؟`, `How many hours are in ${n} days?`, `Combien d'heures y a-t-il dans ${n} jours ?`], t3(24 * n), [...new Set([24 * n - 24, 24 * n + 24, 20 * n, 24 * n + 4])].filter((x) => x !== 24 * n).slice(0, 3).map(t3)));
  for (const km of [2, 3, 5, 7, 10, 12, 15, 20, 25, 50]) out.push(mcq(`kmm:${km}`, "units", "easy", [`كم متراً في ${km} كيلومترات؟`, `How many metres are in ${km} km?`, `Combien de mètres y a-t-il dans ${km} km ?`], t3(km * 1000), [km * 100, km * 10000, km * 1000 + 100].map(t3)));
  for (const kg of [2, 3, 4, 5, 8, 10, 15, 25]) out.push(mcq(`kgg:${kg}`, "units", "easy", [`كم غراماً في ${kg} كيلوغرامات؟`, `How many grams are in ${kg} kg?`, `Combien de grammes y a-t-il dans ${kg} kg ?`], t3(kg * 1000), [kg * 100, kg * 10000, kg * 1000 + 500].map(t3)));
  // النسب المئوية صح/خطأ
  for (const [pct, base] of [[10, 70], [20, 50], [25, 80], [50, 90], [75, 40], [10, 250], [20, 150], [25, 200], [50, 350], [30, 100], [40, 50], [5, 200], [15, 60], [60, 50], [12, 50], [80, 25]]) {
    const v = (pct * base) / 100;
    out.push(tfq(`pcttf1:${pct}:${base}`, "math", "medium", [`${pct}% من ${base} تساوي ${v}.`, `${pct}% of ${base} is ${v}.`, `${pct} % de ${base} font ${String(v).replace(".", ",")}.`], true));
    out.push(tfq(`pcttf0:${pct}:${base}`, "math", "medium", [`${pct}% من ${base} تساوي ${v + 5}.`, `${pct}% of ${base} is ${v + 5}.`, `${pct} % de ${base} font ${String(v + 5).replace(".", ",")}.`], false));
  }
  return dedupeKeys(out.filter((x) => x.a.length === (x.type === "tf" ? 2 : 4)));
}

const MONTHS: T3[] = [["يناير", "January", "janvier"], ["فبراير", "February", "février"], ["مارس", "March", "mars"], ["أبريل", "April", "avril"], ["مايو", "May", "mai"], ["يونيو", "June", "juin"], ["يوليو", "July", "juillet"], ["أغسطس", "August", "août"], ["سبتمبر", "September", "septembre"], ["أكتوبر", "October", "octobre"], ["نوفمبر", "November", "novembre"], ["ديسمبر", "December", "décembre"]];
const DAYS_IN = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const HIJRI: T3[] = [["محرم", "Muharram", "Mouharram"], ["صفر", "Safar", "Safar"], ["ربيع الأول", "Rabi al-Awwal", "Rabia al-Awal"], ["ربيع الآخر", "Rabi al-Thani", "Rabia ath-Thani"], ["جمادى الأولى", "Jumada al-Ula", "Joumada al-Oula"], ["جمادى الآخرة", "Jumada al-Akhirah", "Joumada ath-Thania"], ["رجب", "Rajab", "Rajab"], ["شعبان", "Sha'ban", "Chaabane"], ["رمضان", "Ramadan", "Ramadan"], ["شوال", "Shawwal", "Chawwal"], ["ذو القعدة", "Dhu al-Qadah", "Dhou al-Qi'da"], ["ذو الحجة", "Dhu al-Hijjah", "Dhou al-Hijja"]];
const WEEK: T3[] = [["الاثنين", "Monday", "lundi"], ["الثلاثاء", "Tuesday", "mardi"], ["الأربعاء", "Wednesday", "mercredi"], ["الخميس", "Thursday", "jeudi"], ["الجمعة", "Friday", "vendredi"], ["السبت", "Saturday", "samedi"], ["الأحد", "Sunday", "dimanche"]];
const ORD: T3[] = [["الأول", "1st", "1er"], ["الثاني", "2nd", "2e"], ["الثالث", "3rd", "3e"], ["الرابع", "4th", "4e"], ["الخامس", "5th", "5e"], ["السادس", "6th", "6e"], ["السابع", "7th", "7e"], ["الثامن", "8th", "8e"], ["التاسع", "9th", "9e"], ["العاشر", "10th", "10e"], ["الحادي عشر", "11th", "11e"], ["الثاني عشر", "12th", "12e"]];

function calendar(): Raw[] {
  const out: Raw[] = [];
  MONTHS.forEach((mo, i) => {
    const rand = rng(`month:${i}`);
    const w = pickN(MONTHS.filter((_, j) => j !== i), 3, rand, (x) => x[1]);
    out.push(mcq(`month:${i}`, "calendar", i === 0 || i === 11 ? "easy" : "medium", [`ما الشهر ${ORD[i][0]} في السنة الميلادية؟`, `What is the ${ORD[i][1]} month of the Gregorian year?`, `Quel est le ${ORD[i][2]} mois de l'année grégorienne ?`], mo, w));
    if (i !== 1) out.push(mcq(`mdays:${i}`, "calendar", "medium", [`كم يوماً في شهر ${mo[0]}؟`, `How many days are in ${mo[1]}?`, `Combien de jours compte le mois de ${mo[2]} ?`], t3(DAYS_IN[i]), [28, 29, 30, 31].filter((x) => x !== DAYS_IN[i]).map(t3)));
    if (i < 11) out.push(mcq(`mnext:${i}`, "calendar", "easy", [`ما الشهر الذي يلي ${mo[0]}؟`, `Which month comes after ${mo[1]}?`, `Quel mois vient après ${mo[2]} ?`], MONTHS[i + 1], pickN(MONTHS.filter((_, j) => j !== i + 1 && j !== i), 3, rand, (x) => x[1])));
  });
  HIJRI.forEach((mo, i) => {
    const rand = rng(`hijri:${i}`);
    out.push(mcq(`hijri:${i}`, "calendar", i === 0 || i === 8 || i === 11 ? "easy" : i === 9 || i === 6 || i === 7 ? "medium" : "hard", [`ما الشهر الهجري ${ORD[i][0]}؟`, `What is the ${ORD[i][1]} month of the Hijri calendar?`, `Quel est le ${ORD[i][2]} mois du calendrier hégirien ?`], mo, pickN(HIJRI.filter((_, j) => j !== i), 3, rand, (x) => x[1])));
  });
  WEEK.forEach((d, i) => {
    const rand = rng(`week:${i}`);
    const next = WEEK[(i + 1) % 7], prev = WEEK[(i + 6) % 7];
    out.push(mcq(`wnext:${i}`, "calendar", "easy", [`ما اليوم الذي يلي يوم ${d[0]}؟`, `Which day comes after ${d[1]}?`, `Quel jour vient après ${d[2]} ?`], next, pickN(WEEK.filter((x) => x !== next && x !== d), 3, rand, (x) => x[1])));
    out.push(mcq(`wprev:${i}`, "calendar", "easy", [`ما اليوم الذي يسبق يوم ${d[0]}؟`, `Which day comes before ${d[1]}?`, `Quel jour vient avant ${d[2]} ?`], prev, pickN(WEEK.filter((x) => x !== prev && x !== d), 3, rand, (x) => x[1])));
  });
  out.push(mcq("cal:leap", "calendar", "easy", ["كم يوماً في السنة الكبيسة؟", "How many days are in a leap year?", "Combien de jours compte une année bissextile ?"], t3(366), [t3(365), t3(364), t3(360)]));
  out.push(mcq("cal:febleap", "calendar", "easy", ["كم يوماً في شهر فبراير في السنة الكبيسة؟", "How many days does February have in a leap year?", "Combien de jours compte février une année bissextile ?"], t3(29), [t3(28), t3(30), t3(31)]));
  out.push(mcq("cal:31", "calendar", "hard", ["كم شهراً ميلادياً فيه 31 يوماً؟", "How many Gregorian months have 31 days?", "Combien de mois grégoriens comptent 31 jours ?"], t3(7), [t3(6), t3(5), t3(8)]));
  out.push(tfq("cal:2024leap", "calendar", "medium", ["كانت سنة 2024 سنة كبيسة.", "2024 was a leap year.", "2024 était une année bissextile."], true));
  out.push(tfq("cal:1900leap", "calendar", "hard", ["كانت سنة 1900 سنة كبيسة.", "1900 was a leap year.", "1900 était une année bissextile."], false));
  out.push(tfq("cal:2000leap", "calendar", "hard", ["كانت سنة 2000 سنة كبيسة.", "2000 was a leap year.", "2000 était une année bissextile."], true));
  return out;
}

export function generated(): Raw[] {
  return [...geography(), ...chemistry(), ...arithmetic(), ...calendar()];
}
