/**
 * أدوات بنك الأسئلة في الواجهة: اختيار التصنيف والصعوبة قبل اللعب (فردي، ضد الذكاء الاصطناعي، تحدٍّ، غرفة)،
 * الإبلاغ عن سؤال خاطئ، واقتراح سؤال جديد يذهب إلى مراجعة الإدارة.
 */
import { useState } from "react";
import { api } from "../../lib/api";
import { errorText } from "../../lib/errors";
import { useI18n, useLocalized } from "../../lib/i18n";
import type { Loc } from "../../lib/games";
import { Field, Modal, useAsync, useToast } from "../ui";
import { Icon } from "../Icon";

export const QUIZ_DIFFICULTIES = ["easy", "medium", "hard"] as const;
export type QuizDifficulty = (typeof QUIZ_DIFFICULTIES)[number];
export type QuizChoice = { category: string | null; difficulty: QuizDifficulty | null };
export type QuizCategory = { slug: string; name: Loc; icon: string | null; count: number; easy: number; medium: number; hard: number };
const LANGS = ["ar", "en", "fr"] as const;
const REASONS = ["wrong_answer", "typo", "translation", "outdated", "offensive", "duplicate", "other"] as const;

let cache: Promise<{ items: QuizCategory[] }> | null = null;
/** التصنيفات تتغير نادراً: تُحمَّل مرة واحدة في الجلسة (وتُعاد إن فشل التحميل) */
export function loadQuizCategories() {
  if (!cache) cache = api<{ items: QuizCategory[] }>("/quiz/categories").catch((e) => { cache = null; throw e; });
  return cache;
}

/** يحوّل الاختيار إلى جسم الطلب (يُحذف الفارغ حتى يأخذ الخادم كل البنك) */
export function quizBody(v: QuizChoice) {
  const o: { category?: string; difficulty?: QuizDifficulty } = {};
  if (v.category) o.category = v.category;
  if (v.difficulty) o.difficulty = v.difficulty;
  return Object.keys(o).length ? o : undefined;
}

export function QuizPicker({ value, onChange }: { value: QuizChoice; onChange: (v: QuizChoice) => void }) {
  const { t } = useI18n();
  const L = useLocalized();
  const s = useAsync(loadQuizCategories, []);
  const items = s.data?.items ?? [];
  const cat = items.find((c) => c.slug === value.category) ?? null;
  // عدد الأسئلة المتاحة للاختيار الحالي (يساعد على تجنب تصنيف فيه أسئلة قليلة بالصعوبة المختارة)
  const n = cat ? (value.difficulty ? cat[value.difficulty] : cat.count) : value.difficulty ? items.reduce((a, c) => a + c[value.difficulty!], 0) : items.reduce((a, c) => a + c.count, 0);
  return (
    <div className="stack-1">
      <Field label={t("quiz.category")} hint={s.data ? t("quiz.questionsN", { n }) : undefined}>
        <select className="input" value={value.category ?? ""} disabled={s.loading} onChange={(e) => onChange({ ...value, category: e.target.value || null })}>
          <option value="">{t("quiz.allCategories")}</option>
          {items.map((c) => <option key={c.slug} value={c.slug}>{c.icon ? `${c.icon} ` : ""}{L(c.name)} ({c.count})</option>)}
        </select>
      </Field>
      <Field label={t("quiz.difficulty")}>
        <div className="row" style={{ flexWrap: "wrap", gap: 6 }}>
          <button type="button" className={`chip ${!value.difficulty ? "active" : ""}`} aria-pressed={!value.difficulty} onClick={() => onChange({ ...value, difficulty: null })}>{t("quiz.anyDifficulty")}</button>
          {QUIZ_DIFFICULTIES.map((d) => <button key={d} type="button" className={`chip ${value.difficulty === d ? "active" : ""}`} aria-pressed={value.difficulty === d} onClick={() => onChange({ ...value, difficulty: d })}>{t(`quiz.d.${d}`)}</button>)}
        </div>
      </Field>
    </div>
  );
}

/** نافذة اختيار الأسئلة ثم بدء اختبار فردي */
export function QuizSoloModal({ onStart, onClose, busy }: { onStart: (v: QuizChoice) => void; onClose: () => void; busy: boolean }) {
  const { t } = useI18n();
  const [v, setV] = useState<QuizChoice>({ category: null, difficulty: null });
  return (
    <Modal title={t("quiz.options")} onClose={onClose}>
      <div className="stack">
        <QuizPicker value={v} onChange={setV} />
        <button className="btn btn-primary btn-block" disabled={busy} onClick={() => onStart(v)}>{busy ? t("common.loading") : t("quiz.start")}</button>
      </div>
    </Modal>
  );
}

/** زر الإبلاغ عن السؤال الحالي (يظهر للاعب الذي رأى السؤال؛ الخادم يتحقق من ذلك) */
export function ReportQuestion({ id }: { id: string }) {
  const { t } = useI18n();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<(typeof REASONS)[number]>("wrong_answer");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const send = async () => {
    setBusy(true);
    try {
      const r = await api<{ duplicate: boolean }>(`/quiz/questions/${id}/report`, { body: { reason, note: note.trim() || undefined } });
      toast(t(r.duplicate ? "quiz.alreadyReported" : "quiz.reported"));
      setOpen(false); setNote("");
    } catch (e) { toast(errorText(e, t)); }
    finally { setBusy(false); }
  };
  return (
    <>
      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOpen(true)}><Icon name="flag" size={14} /> {t("quiz.report")}</button>
      {open && (
        <Modal title={t("quiz.reportTitle")} onClose={() => setOpen(false)}>
          <div className="stack">
            <div className="stack-1">{REASONS.map((r) => (
              <label key={r} className="row" style={{ gap: 8, cursor: "pointer" }}><input type="radio" name="qr" checked={reason === r} onChange={() => setReason(r)} /> {t(`quiz.reasons.${r}`)}</label>
            ))}</div>
            <Field label={t("quiz.note")}><textarea className="textarea" rows={2} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
            <button className="btn btn-primary btn-block" disabled={busy} onClick={send}>{busy ? t("common.loading") : t("quiz.report")}</button>
          </div>
        </Modal>
      )}
    </>
  );
}

type Lang = (typeof LANGS)[number];
type Draft = { type: "mcq" | "tf" | "riddle"; difficulty: QuizDifficulty; question: Record<Lang, string>; answers: Array<Record<Lang, string>>; correct: number };
const empty = (): Record<Lang, string> => ({ ar: "", en: "", fr: "" });
export const blankDraft = (type: Draft["type"] = "mcq"): Draft => ({ type, difficulty: "medium", question: empty(), answers: [...Array(type === "tf" ? 2 : 4)].map(empty), correct: 0 });
/** يحذف النصوص الفارغة حتى يتحقق الخادم من اللغات المكتملة فقط */
export function cleanLoc(x: Record<string, string>) {
  const o: Record<string, string> = {};
  for (const l of LANGS) if (x[l]?.trim()) o[l] = x[l].trim();
  return o;
}

/** محرر السؤال بلغاته الثلاث (يُستخدم في الاقتراح وفي لوحة الإدارة) */
export function QuestionEditor({ value, onChange }: { value: Draft; onChange: (v: Draft) => void }) {
  const { t } = useI18n();
  const [lang, setLang] = useState<Lang>("ar");
  const setType = (type: Draft["type"]) => {
    const n = type === "tf" ? 2 : 4;
    const answers = [...value.answers.slice(0, n), ...[...Array(Math.max(0, n - value.answers.length))].map(empty)];
    onChange({ ...value, type, answers, correct: Math.min(value.correct, n - 1) });
  };
  return (
    <div className="stack-1">
      <div className="row" style={{ flexWrap: "wrap", gap: 6 }}>
        {(["mcq", "tf", "riddle"] as const).map((x) => <button key={x} type="button" className={`chip ${value.type === x ? "active" : ""}`} aria-pressed={value.type === x} onClick={() => setType(x)}>{t(`quiz.types.${x}`)}</button>)}
      </div>
      <div className="row" style={{ flexWrap: "wrap", gap: 6 }}>
        {QUIZ_DIFFICULTIES.map((d) => <button key={d} type="button" className={`chip ${value.difficulty === d ? "active" : ""}`} aria-pressed={value.difficulty === d} onClick={() => onChange({ ...value, difficulty: d })}>{t(`quiz.d.${d}`)}</button>)}
      </div>
      <div className="row" role="tablist" style={{ gap: 6 }}>
        {LANGS.map((l) => <button key={l} type="button" role="tab" aria-selected={lang === l} className={`chip ${lang === l ? "active" : ""}`} onClick={() => setLang(l)}>{t(`quiz.lang.${l}`)}{value.question[l].trim() ? " ✓" : ""}</button>)}
      </div>
      <p className="xs muted">{t("quiz.langHint")}</p>
      <div className="stack-1" dir={lang === "ar" ? "rtl" : "ltr"}>
        <Field label={t("quiz.question")}><textarea className="textarea" rows={2} maxLength={300} value={value.question[lang]} onChange={(e) => onChange({ ...value, question: { ...value.question, [lang]: e.target.value } })} /></Field>
        {value.answers.map((a, i) => (
          <div key={i} className="row" style={{ gap: 8, alignItems: "center" }}>
            <input type="radio" name="qcorrect" aria-label={t("quiz.correct")} checked={value.correct === i} onChange={() => onChange({ ...value, correct: i })} />
            <input className="input grow" maxLength={120} placeholder={t("quiz.answerN", { n: i + 1 })} aria-label={t("quiz.answerN", { n: i + 1 })} value={a[lang]} onChange={(e) => onChange({ ...value, answers: value.answers.map((x, j) => (j === i ? { ...x, [lang]: e.target.value } : x)) })} />
            {value.correct === i && <span className="badge badge-success">{t("quiz.correct")}</span>}
          </div>
        ))}
      </div>
    </div>
  );
}

export function SuggestQuestionModal({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  const L = useLocalized();
  const toast = useToast();
  const cats = useAsync(loadQuizCategories, []);
  const [category, setCategory] = useState("");
  const [d, setD] = useState<Draft>(blankDraft());
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const mine = useAsync(() => api<{ items: Array<{ id: string; question: Loc; status: string; reviewNote: string | null }> }>("/quiz/suggestions/mine"), []);
  const send = async () => {
    if (!category) { setErr(t("quiz.category")); return; }
    setBusy(true); setErr(null);
    try {
      await api("/quiz/suggestions", { body: { category, type: d.type, difficulty: d.difficulty, question: cleanLoc(d.question), answers: d.answers.map(cleanLoc), correct: d.correct } });
      toast(t("quiz.sent")); setD(blankDraft(d.type)); mine.reload();
    } catch (e) { setErr(errorText(e, t)); }
    finally { setBusy(false); }
  };
  return (
    <Modal title={t("quiz.suggest")} onClose={onClose}>
      <div className="stack">
        <p className="small muted">{t("quiz.suggestHint")}</p>
        <Field label={t("quiz.category")}>
          <select className="input" value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="">—</option>
            {(cats.data?.items ?? []).map((c) => <option key={c.slug} value={c.slug}>{c.icon ? `${c.icon} ` : ""}{L(c.name)}</option>)}
          </select>
        </Field>
        <QuestionEditor value={d} onChange={setD} />
        {err && <div className="alert alert-error">{err}</div>}
        <button className="btn btn-primary btn-block" disabled={busy} onClick={send}>{busy ? t("common.loading") : t("quiz.suggest")}</button>
        {!!mine.data?.items.length && (
          <div className="stack-1">
            <b className="small">{t("quiz.mine")}</b>
            {mine.data.items.slice(0, 10).map((x) => (
              <div key={x.id} className="row between small"><span className="grow" style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{L(x.question)}</span><span className={`badge ${x.status === "approved" ? "badge-success" : x.status === "rejected" ? "badge-danger" : ""}`}>{t(`quiz.status.${x.status}`)}</span></div>
            ))}
          </div>
        )}
      </div>
    </Modal>
  );
}
