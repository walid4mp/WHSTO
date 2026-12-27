/**
 * أدوات بنك الأسئلة في التطبيق: اختيار التصنيف والصعوبة قبل اللعب، الإبلاغ عن سؤال خاطئ،
 * واقتراح سؤال جديد (يذهب إلى مراجعة الإدارة ولا يظهر في اللعب قبل اعتماده). مطابقة لما في الموقع.
 */
import { useState } from "react";
import { Pressable, View } from "react-native";
import { api } from "../../lib/api";
import { errorText } from "../../lib/errors";
import { useI18n } from "../../lib/i18n";
import { useLocalized, type Loc } from "../../lib/games";
import { useAsync } from "../../lib/useAsync";
import { C, R, S } from "../../lib/theme";
import { Button, Field, Notice, Row, Sheet, Txt, useToast } from "../ui";
import { Choice } from "./RoomBits";

export const QUIZ_DIFFICULTIES = ["easy", "medium", "hard"] as const;
export type QuizDifficulty = (typeof QUIZ_DIFFICULTIES)[number];
export type QuizChoice = { category: string | null; difficulty: QuizDifficulty | null };
type QuizCategory = { slug: string; name: Loc; icon: string | null; count: number; easy: number; medium: number; hard: number };
const LANGS = ["ar", "en", "fr"] as const;
type Lang = (typeof LANGS)[number];
const REASONS = ["wrong_answer", "typo", "translation", "outdated", "offensive", "duplicate", "other"] as const;

let cache: Promise<{ items: QuizCategory[] }> | null = null;
export function loadQuizCategories() {
  if (!cache) cache = api<{ items: QuizCategory[] }>("/quiz/categories").catch((e) => { cache = null; throw e; });
  return cache;
}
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
  const n = cat ? (value.difficulty ? cat[value.difficulty] : cat.count) : items.reduce((a, c) => a + (value.difficulty ? c[value.difficulty] : c.count), 0);
  return (
    <View style={{ gap: S(1.5) }} testID="quiz-picker">
      <Choice label={t("quiz.category")} value={value.category ?? ""} options={[["", t("quiz.allCategories")], ...items.map((c) => [c.slug, `${c.icon ? `${c.icon} ` : ""}${L(c.name)}`] as [string, string])]} onChange={(v) => onChange({ ...value, category: v || null })} />
      <Choice label={t("quiz.difficulty")} value={value.difficulty ?? ""} options={[["", t("quiz.anyDifficulty")], ...QUIZ_DIFFICULTIES.map((d) => [d, t(`quiz.d.${d}`)] as [string, string])]} onChange={(v) => onChange({ ...value, difficulty: (v || null) as QuizDifficulty | null })} />
      {s.data && <Txt variant="faint">{t("quiz.questionsN", { n })}</Txt>}
    </View>
  );
}

export function QuizSoloSheet({ onStart, onClose, busy }: { onStart: (v: QuizChoice) => void; onClose: () => void; busy: boolean }) {
  const { t } = useI18n();
  const [v, setV] = useState<QuizChoice>({ category: null, difficulty: null });
  return (
    <Sheet title={t("quiz.options")} onClose={onClose}>
      <QuizPicker value={v} onChange={setV} />
      <Button full title={t("quiz.start")} loading={busy} disabled={busy} onPress={() => onStart(v)} testID="quiz-start" />
    </Sheet>
  );
}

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
      <Button small kind="ghost" icon="flag" title={t("quiz.report")} onPress={() => setOpen(true)} style={{ alignSelf: "flex-end" }} testID="quiz-report" />
      {open && (
        <Sheet title={t("quiz.reportTitle")} onClose={() => setOpen(false)}>
          <Choice label={t("common.reason")} value={reason} options={REASONS.map((r) => [r, t(`quiz.reasons.${r}`)])} onChange={setReason} />
          <Field label={t("quiz.note")} value={note} onChangeText={setNote} maxLength={300} multiline />
          <Button full title={t("quiz.report")} loading={busy} disabled={busy} onPress={send} />
        </Sheet>
      )}
    </>
  );
}

type Draft = { type: "mcq" | "tf" | "riddle"; difficulty: QuizDifficulty; question: Record<Lang, string>; answers: Array<Record<Lang, string>>; correct: number };
const empty = (): Record<Lang, string> => ({ ar: "", en: "", fr: "" });
const blank = (type: Draft["type"] = "mcq"): Draft => ({ type, difficulty: "medium", question: empty(), answers: [...Array(type === "tf" ? 2 : 4)].map(empty), correct: 0 });
const clean = (x: Record<string, string>) => Object.fromEntries(LANGS.filter((l) => x[l]?.trim()).map((l) => [l, x[l].trim()]));

export function SuggestQuestionSheet({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  const L = useLocalized();
  const toast = useToast();
  const cats = useAsync(loadQuizCategories, []);
  const mine = useAsync(() => api<{ items: Array<{ id: string; question: Loc; status: string }> }>("/quiz/suggestions/mine"), []);
  const [category, setCategory] = useState("");
  const [d, setD] = useState<Draft>(blank());
  const [lang, setLang] = useState<Lang>("ar");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const setType = (type: Draft["type"]) => {
    const n = type === "tf" ? 2 : 4;
    setD({ ...d, type, answers: [...d.answers.slice(0, n), ...[...Array(Math.max(0, n - d.answers.length))].map(empty)], correct: Math.min(d.correct, n - 1) });
  };
  const send = async () => {
    if (!category) { setErr(t("quiz.category")); return; }
    setBusy(true); setErr(null);
    try {
      await api("/quiz/suggestions", { body: { category, type: d.type, difficulty: d.difficulty, question: clean(d.question), answers: d.answers.map(clean), correct: d.correct } });
      toast(t("quiz.sent")); setD(blank(d.type)); mine.reload();
    } catch (e) { setErr(errorText(e, t)); }
    finally { setBusy(false); }
  };
  return (
    <Sheet title={t("quiz.suggest")} onClose={onClose}>
      <Txt variant="muted">{t("quiz.suggestHint")}</Txt>
      <Choice label={t("quiz.category")} value={category} options={(cats.data?.items ?? []).map((c) => [c.slug, `${c.icon ? `${c.icon} ` : ""}${L(c.name)}`] as [string, string])} onChange={setCategory} />
      <Choice label={t("quiz.type")} value={d.type} options={(["mcq", "tf", "riddle"] as const).map((x) => [x, t(`quiz.types.${x}`)])} onChange={setType} />
      <Choice label={t("quiz.difficulty")} value={d.difficulty} options={QUIZ_DIFFICULTIES.map((x) => [x, t(`quiz.d.${x}`)])} onChange={(v) => setD({ ...d, difficulty: v })} />
      <Choice label={t("common.language")} value={lang} options={LANGS.map((l) => [l, `${t(`quiz.lang.${l}`)}${d.question[l].trim() ? " ✓" : ""}`])} onChange={setLang} />
      <Txt variant="faint">{t("quiz.langHint")}</Txt>
      <Field label={t("quiz.question")} value={d.question[lang]} maxLength={300} multiline onChangeText={(v) => setD({ ...d, question: { ...d.question, [lang]: v } })} />
      {d.answers.map((a, i) => (
        <Row key={i} gap={1}>
          <Pressable accessibilityRole="radio" accessibilityState={{ checked: d.correct === i }} accessibilityLabel={t("quiz.correct")} onPress={() => setD({ ...d, correct: i })}
            style={{ width: 26, height: 26, borderRadius: R.pill, borderWidth: 2, borderColor: d.correct === i ? C.success : C.border, alignItems: "center", justifyContent: "center" }}>
            {d.correct === i && <View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: C.success }} />}
          </Pressable>
          <View style={{ flex: 1 }}><Field placeholder={t("quiz.answerN", { n: i + 1 })} accessibilityLabel={t("quiz.answerN", { n: i + 1 })} value={a[lang]} maxLength={120} onChangeText={(v) => setD({ ...d, answers: d.answers.map((x, j) => (j === i ? { ...x, [lang]: v } : x)) })} /></View>
        </Row>
      ))}
      {err && <Notice text={err} />}
      <Button full title={t("quiz.suggest")} loading={busy} disabled={busy} onPress={send} />
      {!!mine.data?.items.length && (
        <View style={{ gap: S(0.75) }}>
          <Txt variant="label">{t("quiz.mine")}</Txt>
          {mine.data.items.slice(0, 10).map((x) => (
            <Row key={x.id} style={{ justifyContent: "space-between" }}><Txt numberOfLines={1} style={{ flex: 1 }}>{L(x.question)}</Txt><Txt variant="faint">{t(`quiz.status.${x.status}`)}</Txt></Row>
          ))}
        </View>
      )}
    </Sheet>
  );
}
