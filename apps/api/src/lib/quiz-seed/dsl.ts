/** صيغة مختصرة لكتابة الأسئلة اليدوية بثلاث لغات. الخيار الأول دائماً هو الصحيح، ويُخلط ترتيبه عند البذر. */
export type T3 = [ar: string, en: string, fr: string];
export type Diff = "easy" | "medium" | "hard";
export interface Raw { cat: string; type: "mcq" | "tf" | "riddle"; d: Diff; q: Partial<Record<"ar" | "en" | "fr", string>>; a: Array<Partial<Record<"ar" | "en" | "fr", string>>>; c: number; key?: string }
const D = { e: "easy", m: "medium", h: "hard" } as const;
const L = (t: T3) => ({ ar: t[0], en: t[1], fr: t[2] });

/** اختيار من متعدد: m("e", سؤال, الصحيح, خطأ1, خطأ2, خطأ3) */
export const m = (d: keyof typeof D, q: T3, ok: T3, ...wrong: [T3, T3, T3]) => (cat: string): Raw => ({ cat, type: "mcq", d: D[d], q: L(q), a: [ok, ...wrong].map(L), c: 0 });
/** لغز (نفس صيغة الاختيار من متعدد) */
export const r = (d: keyof typeof D, q: T3, ok: T3, ...wrong: [T3, T3, T3]) => (cat: string): Raw => ({ cat, type: "riddle", d: D[d], q: L(q), a: [ok, ...wrong].map(L), c: 0 });
/** صح أو خطأ */
export const tf = (d: keyof typeof D, q: T3, truth: boolean) => (cat: string): Raw => ({ cat, type: "tf", d: D[d], q: L(q), a: [TRUE, FALSE].map(L), c: truth ? 0 : 1 });
/** سؤال بالعربية فقط (قواعد اللغة العربية وأدبها) */
export const ma = (d: keyof typeof D, q: string, ok: string, ...wrong: [string, string, string]) => (cat: string): Raw => ({ cat, type: "mcq", d: D[d], q: { ar: q }, a: [ok, ...wrong].map((ar) => ({ ar })), c: 0 });
export const tfa = (d: keyof typeof D, q: string, truth: boolean) => (cat: string): Raw => ({ cat, type: "tf", d: D[d], q: { ar: q }, a: [{ ar: TRUE[0] }, { ar: FALSE[0] }], c: truth ? 0 : 1 });

export const TRUE: T3 = ["صح", "True", "Vrai"];
export const FALSE: T3 = ["خطأ", "False", "Faux"];
export const block = (cat: string, items: Array<(cat: string) => Raw>): Raw[] => items.map((f) => f(cat));
