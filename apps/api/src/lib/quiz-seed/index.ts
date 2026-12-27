/**
 * البنك المدمج لأسئلة الاختبار: التصنيفات وكل الأسئلة (المدمجة سابقاً + اليدوية + المولَّدة من الجداول).
 * seedQuiz() تُدخل ما ليس موجوداً فقط (بالمفتاح الثابت seed_key)، فلا تعيد سؤالاً عدّلته الإدارة أو رفضته أو أرشفته.
 */
import { createHash } from "node:crypto";
import { inArray } from "drizzle-orm";
import { db, schema } from "../../db/index.js";
import { QUIZ_BANK } from "../quiz-bank.js";
import { checkQuestion, questionHash } from "../quiz.js";
import { generated, rng } from "./generated.js";
import { CULTURE } from "./hand-culture.js";
import { MIND } from "./hand-mind.js";
import { SCIENCE } from "./hand-science.js";
import type { Raw } from "./dsl.js";

export const QUIZ_CATEGORIES: Array<{ slug: string; icon: string; name: { ar: string; en: string; fr: string } }> = [
  { slug: "general", icon: "🎯", name: { ar: "ثقافة عامة", en: "General knowledge", fr: "Culture générale" } },
  { slug: "capitals", icon: "🏛️", name: { ar: "العواصم", en: "Capitals", fr: "Capitales" } },
  { slug: "continents", icon: "🌍", name: { ar: "الدول والقارات", en: "Countries & continents", fr: "Pays et continents" } },
  { slug: "geography", icon: "🗺️", name: { ar: "جغرافيا", en: "Geography", fr: "Géographie" } },
  { slug: "currencies", icon: "💰", name: { ar: "العملات", en: "Currencies", fr: "Monnaies" } },
  { slug: "history", icon: "📜", name: { ar: "التاريخ", en: "History", fr: "Histoire" } },
  { slug: "islamic", icon: "🕌", name: { ar: "الثقافة الإسلامية", en: "Islamic culture", fr: "Culture islamique" } },
  { slug: "arabic", icon: "📖", name: { ar: "اللغة العربية", en: "Arabic language", fr: "Langue arabe" } },
  { slug: "languages", icon: "🗣️", name: { ar: "لغات العالم", en: "World languages", fr: "Langues du monde" } },
  { slug: "science", icon: "🔬", name: { ar: "العلوم", en: "Science", fr: "Sciences" } },
  { slug: "chemistry", icon: "⚗️", name: { ar: "الكيمياء والعناصر", en: "Chemistry & elements", fr: "Chimie et éléments" } },
  { slug: "space", icon: "🪐", name: { ar: "الفضاء والفلك", en: "Space & astronomy", fr: "Espace et astronomie" } },
  { slug: "human_body", icon: "🫀", name: { ar: "جسم الإنسان", en: "Human body", fr: "Corps humain" } },
  { slug: "animals", icon: "🐾", name: { ar: "عالم الحيوان", en: "Animals", fr: "Animaux" } },
  { slug: "nature", icon: "🌿", name: { ar: "الطبيعة والنبات", en: "Nature & plants", fr: "Nature et plantes" } },
  { slug: "math", icon: "➗", name: { ar: "الرياضيات", en: "Mathematics", fr: "Mathématiques" } },
  { slug: "mental_math", icon: "🧮", name: { ar: "الحساب الذهني", en: "Mental arithmetic", fr: "Calcul mental" } },
  { slug: "units", icon: "📏", name: { ar: "الوحدات والقياس", en: "Units & measures", fr: "Unités et mesures" } },
  { slug: "calendar", icon: "📅", name: { ar: "الوقت والتقويم", en: "Time & calendar", fr: "Temps et calendrier" } },
  { slug: "logic", icon: "🧠", name: { ar: "منطق وذكاء", en: "Logic & IQ", fr: "Logique" } },
  { slug: "riddles", icon: "🧩", name: { ar: "ألغاز", en: "Riddles", fr: "Énigmes" } },
  { slug: "sports", icon: "🏅", name: { ar: "الرياضة", en: "Sports", fr: "Sports" } },
  { slug: "football", icon: "⚽", name: { ar: "كرة القدم", en: "Football", fr: "Football" } },
  { slug: "technology", icon: "💻", name: { ar: "التقنية والحاسوب", en: "Technology", fr: "Technologie" } },
  { slug: "art", icon: "🎨", name: { ar: "الأدب والفن", en: "Literature & art", fr: "Littérature et art" } },
  { slug: "food", icon: "🍲", name: { ar: "المطبخ العالمي", en: "World food", fr: "Cuisine du monde" } },
];

const keyOf = (x: Raw) => x.key ?? `${x.cat}:${createHash("sha1").update(x.q.ar ?? x.q.en ?? "").digest("hex").slice(0, 12)}`;

/** كل أسئلة البنك المدمج، والخيار الصحيح في موضع حتمي مختلف لكل سؤال (غير الصح/الخطأ) */
export function seedQuestions(): Array<Raw & { key: string }> {
  const legacy: Raw[] = QUIZ_BANK.map((x, i) => ({ key: `legacy:${i}`, cat: "general", type: "mcq", d: "medium", q: x.q, a: [...x.a], c: x.c }));
  // السؤال المكرر (النص والإجابة الصحيحة نفسهما) يُحذف ويبقى أول ظهور له
  const seen = new Set<string>();
  const all = [...legacy, ...SCIENCE, ...CULTURE, ...MIND, ...generated()].map((x) => ({ ...x, key: keyOf(x) }))
    .filter((x) => { const h = questionHash(x.q, x.a, x.c); return seen.has(h) ? false : (seen.add(h), true); });
  return all.map((x) => {
    if (x.type === "tf" || x.key.startsWith("legacy:")) return x;
    const rand = rng(`pos:${x.key}`);
    const pos = Math.floor(rand() * x.a.length);
    const a = [...x.a];
    const [ok] = a.splice(x.c, 1);
    a.splice(pos, 0, ok);
    return { ...x, a, c: pos };
  });
}

export async function seedQuiz(): Promise<{ categories: number; inserted: number }> {
  const C = schema.quizCategories, Q = schema.quizQuestions;
  await db.insert(C).values(QUIZ_CATEGORIES.map((c, i) => ({ slug: c.slug, name: c.name, icon: c.icon, sort: (i + 1) * 10 }))).onConflictDoNothing({ target: C.slug });
  const cats = new Map((await db.select({ id: C.id, slug: C.slug }).from(C)).map((c) => [c.slug, c.id]));
  const items = seedQuestions();
  const have = new Set<string>();
  for (let i = 0; i < items.length; i += 1000) {
    const keys = items.slice(i, i + 1000).map((x) => x.key);
    for (const r of await db.select({ k: Q.seedKey }).from(Q).where(inArray(Q.seedKey, keys))) if (r.k) have.add(r.k);
  }
  const rows: Array<typeof Q.$inferInsert> = [];
  for (const x of items) {
    if (have.has(x.key)) continue;
    const cat = cats.get(x.cat);
    const v = checkQuestion({ type: x.type, question: x.q, answers: x.a, correct: x.c });
    if (!cat || !v.ok) { console.warn("quiz seed skipped", x.key, v.ok ? "no_category" : v.error); continue; }
    rows.push({ categoryId: cat, type: x.type, difficulty: x.d, ...v.v, status: "approved", source: "seed", seedKey: x.key, reviewedAt: new Date() });
  }
  let inserted = 0;
  for (let i = 0; i < rows.length; i += 200) inserted += (await db.insert(Q).values(rows.slice(i, i + 200)).onConflictDoNothing().returning({ id: Q.id })).length;
  return { categories: cats.size, inserted };
}
