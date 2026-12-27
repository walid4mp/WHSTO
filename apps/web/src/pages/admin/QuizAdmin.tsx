/**
 * إدارة بنك الأسئلة: الإحصاءات، قائمة الأسئلة مع التصفية والتحديد الجماعي، المراجعة (اعتماد/رفض/أرشفة)،
 * إنشاء وتعديل بثلاث لغات، بلاغات اللاعبين، التصنيفات، والاستيراد الجماعي من JSON.
 * كل الإجراءات عبر /v1/admin/quiz/* (صلاحية quiz.manage) وتُسجَّل في سجل التدقيق على الخادم.
 */
import { useState } from "react";
import { api } from "../../lib/api";
import { errorText } from "../../lib/errors";
import { useI18n, useLocalized } from "../../lib/i18n";
import { fmtNum } from "../../lib/format";
import { Async, Empty, Field, Modal, Tabs, UserLine, useAsync, useToast } from "../../components/ui";
import { Icon } from "../../components/Icon";
import { QUIZ_DIFFICULTIES, QuestionEditor, blankDraft, cleanLoc } from "../../components/games/Quiz";
import { Head, useReason, type Loc, type UC } from "./shared";

const STATUSES = ["pending", "approved", "rejected", "archived"] as const;
const TYPES = ["mcq", "tf", "riddle"] as const;
const LANGS = ["ar", "en", "fr"] as const;
const SOURCES = ["seed", "admin", "user", "import"] as const;
type PLoc = Partial<Loc>;
type Cat = { id: string; slug: string; name: Loc; icon: string | null; sort: number; active: boolean; count: number };
type Question = {
  id: string; categoryId: string; type: (typeof TYPES)[number]; difficulty: (typeof QUIZ_DIFFICULTIES)[number]; question: PLoc; answers: PLoc[]; correct: number;
  explanation: PLoc | null; langs: string; status: (typeof STATUSES)[number]; source: (typeof SOURCES)[number]; reviewNote: string | null;
  shownCount: number; answeredCount: number; correctCount: number; openReports: number; category: { id: string; slug: string; name: Loc };
};
type Stats = {
  totals: Record<"total" | "pending" | "approved" | "rejected" | "archived" | "reported" | "userSuggested" | "mcq" | "tf" | "riddle" | "easy" | "medium" | "hard" | "ar" | "en" | "fr" | "openReports", number>;
  byCategory: Array<{ id: string; slug: string; name: Loc; approved: number; pending: number }>;
  suspicious: Array<{ id: string; question: PLoc; answered: number; correct: number }>;
};
type Tab = "stats" | "questions" | "review" | "reports" | "categories" | "import";
const loadCats = () => api<{ items: Cat[] }>("/admin/quiz/categories");
/** نص السؤال بلغة الواجهة، وإلا بأول لغة متاحة */
function useText() {
  const { locale } = useI18n();
  return (x: PLoc | null | undefined) => (x ? x[locale as keyof Loc] || x.ar || x.en || x.fr || "" : "");
}

export default function QuizAdmin() {
  const { t } = useI18n();
  const [tab, setTab] = useState<Tab>("stats");
  return (
    <>
      <Head title={t("admin.quiz")} />
      <Tabs value={tab} onChange={setTab} items={[
        ["stats", t("quiz.admin.stats")], ["questions", t("quiz.admin.questions")], ["review", t("quiz.admin.review")],
        ["reports", t("quiz.admin.reports")], ["categories", t("quiz.admin.categories")], ["import", t("quiz.admin.import")],
      ]} />
      <div style={{ marginTop: 16 }}>
        {tab === "stats" && <StatsTab />}
        {tab === "questions" && <QuestionsTab key="q" />}
        {tab === "review" && <QuestionsTab key="r" preset={{ status: "pending" }} />}
        {tab === "reports" && <ReportsTab />}
        {tab === "categories" && <CategoriesTab />}
        {tab === "import" && <ImportTab />}
      </div>
    </>
  );
}

function StatsTab() {
  const { t, locale } = useI18n();
  const L = useLocalized();
  const txt = useText();
  const s = useAsync(() => api<Stats>("/admin/quiz/stats"), []);
  const n = (x: number) => fmtNum(x, locale);
  return (
    <Async s={s}>{(d) => (
      <div className="stack">
        <div className="grid-3">
          <div className="stat"><div className="l">{t("quiz.admin.total")}</div><div className="v">{n(d.totals.total)}</div></div>
          {STATUSES.map((x) => <div key={x} className="stat"><div className="l">{t(`quiz.status.${x}`)}</div><div className="v">{n(d.totals[x])}</div></div>)}
          <div className="stat"><div className="l">{t("quiz.admin.openReports")}</div><div className="v">{n(d.totals.openReports)}</div></div>
          <div className="stat"><div className="l">{t("quiz.admin.userSuggested")}</div><div className="v">{n(d.totals.userSuggested)}</div></div>
        </div>
        <div className="grid-3">
          <div className="card stack-1"><b className="small">{t("quiz.admin.byType")}</b>{TYPES.map((x) => <div key={x} className="row between small"><span>{t(`quiz.types.${x}`)}</span><b>{n(d.totals[x])}</b></div>)}</div>
          <div className="card stack-1"><b className="small">{t("quiz.admin.byDifficulty")}</b>{QUIZ_DIFFICULTIES.map((x) => <div key={x} className="row between small"><span>{t(`quiz.d.${x}`)}</span><b>{n(d.totals[x])}</b></div>)}</div>
          <div className="card stack-1"><b className="small">{t("quiz.admin.byLang")}</b>{LANGS.map((x) => <div key={x} className="row between small"><span>{t(`quiz.lang.${x}`)}</span><b>{n(d.totals[x])}</b></div>)}</div>
        </div>
        <div className="table-wrap"><table className="table">
          <thead><tr><th>{t("quiz.admin.byCategory")}</th><th>{t("quiz.status.approved")}</th><th>{t("quiz.status.pending")}</th></tr></thead>
          <tbody>{d.byCategory.map((c) => <tr key={c.id}><td>{L(c.name)} <span className="xs faint">{c.slug}</span></td><td>{n(c.approved)}</td><td>{n(c.pending)}</td></tr>)}</tbody>
        </table></div>
        {d.suspicious.length > 0 && (
          <div className="card stack-1">
            <b className="small">{t("quiz.admin.suspicious")}</b>
            {d.suspicious.map((q) => <div key={q.id} className="row between small"><span>{txt(q.question)}</span><span className="badge badge-warning">{Math.round((q.correct / Math.max(1, q.answered)) * 100)}% · {n(q.answered)}</span></div>)}
          </div>
        )}
      </div>
    )}</Async>
  );
}

type Filters = { status?: string; category?: string; difficulty?: string; type?: string; lang?: string; missingLang?: string; source?: string; reported?: string; q?: string };
function QuestionsTab({ preset = {} }: { preset?: Filters }) {
  const { t, locale } = useI18n();
  const L = useLocalized();
  const txt = useText();
  const toast = useToast();
  const reason = useReason();
  const cats = useAsync(loadCats, []);
  const [f, setF] = useState<Filters>(preset);
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [edit, setEdit] = useState<Question | "new" | null>(null);
  const [busy, setBusy] = useState(false);
  const query = Object.fromEntries(Object.entries({ ...f, page: String(page) }).filter(([, v]) => v)) as Record<string, string>;
  const s = useAsync(() => api<{ items: Question[]; total: number; pageSize: number }>("/admin/quiz/questions", { query }), [JSON.stringify(query)]);
  const setFilter = (k: keyof Filters, v: string) => { setF((x) => ({ ...x, [k]: v || undefined })); setPage(1); setSel(new Set()); };
  const review = async (ids: string[], decision: "approve" | "reject" | "archive" | "restore") => {
    let note: string | undefined;
    if (decision === "reject") { const r = await reason.ask(t("quiz.admin.rejectReason")); if (!r) return; note = r; }
    setBusy(true);
    try { const r = await api<{ updated: number }>("/admin/quiz/questions/review", { body: { ids, decision, note } }); toast(`${t("quiz.admin.saved")} (${r.updated})`); setSel(new Set()); s.reload(); }
    catch (e) { toast(errorText(e, t)); }
    finally { setBusy(false); }
  };
  const sel1 = [...sel];
  const sel2 = (id: string) => setSel((x) => { const y = new Set(x); if (y.has(id)) y.delete(id); else y.add(id); return y; });
  const select = (k: keyof Filters, opts: ReadonlyArray<readonly [string, string]>, label: string) => (
    <select className="select" aria-label={label} value={f[k] ?? ""} onChange={(e) => setFilter(k, e.target.value)} style={{ width: "auto", minWidth: 120 }}>
      <option value="">{label}: {t("quiz.admin.any")}</option>
      {opts.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
    </select>
  );
  return (
    <div className="stack">
      {reason.el}
      <form className="row wrap" style={{ gap: 8 }} onSubmit={(e) => { e.preventDefault(); setFilter("q", q.trim()); }}>
        <input className="input" style={{ maxWidth: 260 }} placeholder={t("quiz.admin.search")} aria-label={t("quiz.admin.search")} value={q} onChange={(e) => setQ(e.target.value)} />
        {!preset.status && select("status", STATUSES.map((x) => [x, t(`quiz.status.${x}`)] as const), t("common.status"))}
        {select("category", (cats.data?.items ?? []).map((c) => [c.id, `${c.icon ?? ""} ${L(c.name)}`] as const), t("quiz.category"))}
        {select("difficulty", QUIZ_DIFFICULTIES.map((x) => [x, t(`quiz.d.${x}`)] as const), t("quiz.difficulty"))}
        {select("type", TYPES.map((x) => [x, t(`quiz.types.${x}`)] as const), t("quiz.type"))}
        {select("source", SOURCES.map((x) => [x, t(`quiz.admin.sources.${x}`)] as const), t("quiz.admin.source"))}
        {select("missingLang", LANGS.map((x) => [x, t(`quiz.lang.${x}`)] as const), t("quiz.admin.missingLang"))}
        <label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={f.reported === "true"} onChange={(e) => setFilter("reported", e.target.checked ? "true" : "")} /> {t("quiz.admin.reportedOnly")}</label>
        <button className="btn btn-sm">{t("common.search")}</button>
        <span className="grow" />
        <button type="button" className="btn btn-primary btn-sm" onClick={() => setEdit("new")}><Icon name="plus" size={16} /> {t("quiz.admin.newQuestion")}</button>
      </form>
      {sel.size > 0 && (
        <div className="card row wrap" style={{ gap: 8 }}>
          <b className="small">{t("quiz.admin.selected", { n: sel.size })}</b>
          <button className="btn btn-sm btn-primary" disabled={busy} onClick={() => review(sel1, "approve")}>{t("quiz.admin.approve")}</button>
          <button className="btn btn-sm" disabled={busy} onClick={() => review(sel1, "reject")}>{t("quiz.admin.reject")}</button>
          <button className="btn btn-sm" disabled={busy} onClick={() => review(sel1, "archive")}>{t("quiz.admin.archive")}</button>
          <button className="btn btn-sm btn-ghost" disabled={busy} onClick={() => review(sel1, "restore")}>{t("quiz.admin.restore")}</button>
        </div>
      )}
      <Async s={s}>{(d) => d.items.length === 0 ? <Empty icon="help" title={t("common.empty")} /> : (
        <>
          <p className="xs muted" style={{ margin: 0 }}>{t("common.total")}: {fmtNum(d.total, locale)}</p>
          <div className="table-wrap"><table className="table">
            <thead><tr>
              <th><input type="checkbox" aria-label={t("common.all")} checked={d.items.every((x) => sel.has(x.id))} onChange={(e) => setSel(e.target.checked ? new Set(d.items.map((x) => x.id)) : new Set())} /></th>
              <th>{t("quiz.question")}</th><th>{t("quiz.category")}</th><th>{t("quiz.type")}</th><th>{t("quiz.difficulty")}</th><th>{t("common.status")}</th>
              <th>{t("quiz.admin.shown")}</th><th>{t("quiz.admin.accuracy")}</th><th>{t("common.actions")}</th>
            </tr></thead>
            <tbody>{d.items.map((x) => (
              <tr key={x.id}>
                <td><input type="checkbox" aria-label={txt(x.question)} checked={sel.has(x.id)} onChange={() => sel2(x.id)} /></td>
                <td style={{ maxWidth: 380 }}>
                  <div>{txt(x.question)}</div>
                  <div className="xs muted">✓ {txt(x.answers[x.correct])} · {x.langs}{x.openReports > 0 && <span className="badge badge-danger" style={{ marginInlineStart: 6 }}><Icon name="flag" size={12} /> {x.openReports}</span>}</div>
                  {x.reviewNote && <div className="xs faint">{x.reviewNote}</div>}
                </td>
                <td className="small">{L(x.category.name)}</td>
                <td className="small">{t(`quiz.types.${x.type}`)}</td>
                <td className="small">{t(`quiz.d.${x.difficulty}`)}</td>
                <td><span className={`badge ${x.status === "approved" ? "badge-success" : x.status === "pending" ? "badge-warning" : x.status === "rejected" ? "badge-danger" : ""}`}>{t(`quiz.status.${x.status}`)}</span><div className="xs faint">{t(`quiz.admin.sources.${x.source}`)}</div></td>
                <td className="small">{fmtNum(x.shownCount, locale)}</td>
                <td className="small">{x.answeredCount ? `${Math.round((x.correctCount / x.answeredCount) * 100)}%` : "—"}</td>
                <td><div className="row" style={{ gap: 4 }}>
                  <button className="icon-btn" aria-label={t("quiz.admin.edit")} onClick={() => setEdit(x)}><Icon name="edit" size={16} /></button>
                  {x.status !== "approved" && <button className="icon-btn" aria-label={t("quiz.admin.approve")} disabled={busy} onClick={() => review([x.id], "approve")}><Icon name="check" size={16} /></button>}
                  {x.status !== "rejected" && <button className="icon-btn" aria-label={t("quiz.admin.reject")} disabled={busy} onClick={() => review([x.id], "reject")}><Icon name="x" size={16} /></button>}
                </div></td>
              </tr>
            ))}</tbody>
          </table></div>
          <div className="row" style={{ gap: 8, justifyContent: "center" }}>
            <button className="btn btn-sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>{t("common.back")}</button>
            <span className="small">{page} / {Math.max(1, Math.ceil(d.total / d.pageSize))}</span>
            <button className="btn btn-sm" disabled={page * d.pageSize >= d.total} onClick={() => setPage((p) => p + 1)}>{t("common.next")}</button>
          </div>
        </>
      )}</Async>
      {edit && cats.data && <EditQuestion q={edit === "new" ? null : edit} cats={cats.data.items} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); s.reload(); }} />}
    </div>
  );
}

function EditQuestion({ q, cats, onClose, onSaved }: { q: Question | null; cats: Cat[]; onClose: () => void; onSaved: () => void }) {
  const { t } = useI18n();
  const L = useLocalized();
  const toast = useToast();
  const full = (x: PLoc | null | undefined) => ({ ar: x?.ar ?? "", en: x?.en ?? "", fr: x?.fr ?? "" });
  const [cat, setCat] = useState(q?.categoryId ?? "");
  const [d, setD] = useState(q ? { type: q.type, difficulty: q.difficulty, question: full(q.question), answers: q.answers.map(full), correct: q.correct } : blankDraft());
  const [expl, setExpl] = useState(full(q?.explanation));
  const [approve, setApprove] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (!cat) { setErr(t("quiz.category")); return; }
    setBusy(true); setErr(null);
    const e = cleanLoc(expl);
    const body = { categoryId: cat, type: d.type, difficulty: d.difficulty, question: cleanLoc(d.question), answers: d.answers.map(cleanLoc), correct: d.correct, explanation: Object.keys(e).length ? e : null };
    try {
      if (q) await api(`/admin/quiz/questions/${q.id}`, { method: "PATCH", body });
      else await api("/admin/quiz/questions", { body: { ...body, approve } });
      toast(t("quiz.admin.saved")); onSaved();
    } catch (x) { setErr(errorText(x, t)); setBusy(false); }
  };
  return (
    <Modal title={q ? t("quiz.admin.edit") : t("quiz.admin.newQuestion")} onClose={onClose}>
      <div className="stack">
        <Field label={t("quiz.category")}>
          <select className="select" value={cat} onChange={(e) => setCat(e.target.value)}>
            <option value="">—</option>
            {cats.map((c) => <option key={c.id} value={c.id}>{c.icon ? `${c.icon} ` : ""}{L(c.name)}</option>)}
          </select>
        </Field>
        <QuestionEditor value={d} onChange={setD} />
        <details><summary className="small">{t("quiz.admin.explanation")}</summary>
          <div className="stack-1" style={{ marginTop: 8 }}>{LANGS.map((l) => <input key={l} className="input" dir={l === "ar" ? "rtl" : "ltr"} maxLength={400} placeholder={t(`quiz.lang.${l}`)} aria-label={`${t("quiz.admin.explanation")} ${t(`quiz.lang.${l}`)}`} value={expl[l]} onChange={(e) => setExpl({ ...expl, [l]: e.target.value })} />)}</div>
        </details>
        {!q && <label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={approve} onChange={(e) => setApprove(e.target.checked)} /> {t("quiz.admin.approveNow")}</label>}
        {err && <div className="alert alert-error">{err}</div>}
        <button className="btn btn-primary btn-block" disabled={busy} onClick={save}>{busy ? t("common.loading") : t("common.save")}</button>
      </div>
    </Modal>
  );
}

type Report = { id: string; reason: string; note: string | null; createdAt: string; user: UC; question: { id: string; question: PLoc; answers: PLoc[]; correct: number; status: string } };
function ReportsTab() {
  const { t } = useI18n();
  const txt = useText();
  const toast = useToast();
  const s = useAsync(() => api<{ items: Report[] }>("/admin/quiz/reports"), []);
  const [edit, setEdit] = useState<Question | null>(null);
  const cats = useAsync(loadCats, []);
  const resolve = async (id: string, action: "fixed" | "dismissed") => {
    try { await api(`/admin/quiz/questions/${id}/reports/resolve`, { body: { action } }); toast(t(action === "fixed" ? "quiz.admin.fixed" : "quiz.admin.dismissed")); s.reload(); }
    catch (e) { toast(errorText(e, t)); }
  };
  const openEdit = async (id: string) => {
    try { const r = await api<{ items: Question[] }>("/admin/quiz/questions", { query: { id } }); if (r.items[0]) setEdit(r.items[0]); }
    catch (e) { toast(errorText(e, t)); }
  };
  // بلاغات السؤال نفسه تُعرض معاً
  const groups = (items: Report[]) => [...items.reduce((m, r) => m.set(r.question.id, [...(m.get(r.question.id) ?? []), r]), new Map<string, Report[]>()).values()];
  return (
    <Async s={s}>{(d) => d.items.length === 0 ? <Empty icon="flag" title={t("quiz.admin.noReports")} /> : (
      <div className="stack">
        {groups(d.items).map((rs) => {
          const q = rs[0].question;
          return (
            <div key={q.id} className="card stack-1">
              <b>{txt(q.question)}</b>
              <div className="stack-1">{q.answers.map((a, i) => <div key={i} className={`small ${i === q.correct ? "" : "muted"}`}>{i === q.correct ? "✓ " : "· "}{txt(a)}</div>)}</div>
              {rs.map((r) => (
                <div key={r.id} className="row between small" style={{ gap: 8, borderTop: "1px solid var(--border)", paddingTop: 6 }}>
                  <UserLine u={r.user} size={24} />
                  <span className="grow"><span className="badge">{t(`quiz.reasons.${r.reason}`)}</span> {r.note}</span>
                </div>
              ))}
              <div className="row wrap" style={{ gap: 6 }}>
                <button className="btn btn-sm" onClick={() => void openEdit(q.id)}><Icon name="edit" size={14} /> {t("quiz.admin.edit")}</button>
                <button className="btn btn-sm btn-primary" onClick={() => resolve(q.id, "fixed")}>{t("quiz.admin.resolveFixed")}</button>
                <button className="btn btn-sm btn-ghost" onClick={() => resolve(q.id, "dismissed")}>{t("quiz.admin.resolveDismiss")}</button>
              </div>
            </div>
          );
        })}
        {edit && cats.data && <EditQuestion q={edit} cats={cats.data.items} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); s.reload(); }} />}
      </div>
    )}</Async>
  );
}

function CategoriesTab() {
  const { t, locale } = useI18n();
  const toast = useToast();
  const s = useAsync(loadCats, []);
  const [edit, setEdit] = useState<Cat | "new" | null>(null);
  const toggle = async (c: Cat) => {
    try { await api(`/admin/quiz/categories/${c.id}`, { method: "PATCH", body: { active: !c.active } }); s.reload(); }
    catch (e) { toast(errorText(e, t)); }
  };
  return (
    <div className="stack">
      <div className="row" style={{ justifyContent: "flex-end" }}><button className="btn btn-primary btn-sm" onClick={() => setEdit("new")}><Icon name="plus" size={16} /> {t("quiz.admin.newCategory")}</button></div>
      <Async s={s}>{(d) => (
        <div className="table-wrap"><table className="table">
          <thead><tr><th>{t("quiz.admin.icon")}</th><th>{t("quiz.admin.name")}</th><th>{t("quiz.admin.slug")}</th><th>{t("quiz.admin.sort")}</th><th>{t("quiz.admin.count")}</th><th>{t("quiz.admin.active")}</th><th>{t("common.actions")}</th></tr></thead>
          <tbody>{d.items.map((c) => (
            <tr key={c.id}>
              <td>{c.icon}</td><td>{c.name.ar} · {c.name.en} · {c.name.fr}</td><td className="small">{c.slug}</td><td className="small">{c.sort}</td><td className="small">{fmtNum(c.count, locale)}</td>
              <td><input type="checkbox" aria-label={t("quiz.admin.active")} checked={c.active} onChange={() => void toggle(c)} /></td>
              <td><button className="icon-btn" aria-label={t("common.edit")} onClick={() => setEdit(c)}><Icon name="edit" size={16} /></button></td>
            </tr>
          ))}</tbody>
        </table></div>
      )}</Async>
      {edit && <EditCategory c={edit === "new" ? null : edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); s.reload(); }} />}
    </div>
  );
}

function EditCategory({ c, onClose, onSaved }: { c: Cat | null; onClose: () => void; onSaved: () => void }) {
  const { t } = useI18n();
  const [slug, setSlug] = useState(c?.slug ?? "");
  const [name, setName] = useState<Loc>(c?.name ?? { ar: "", en: "", fr: "" });
  const [icon, setIcon] = useState(c?.icon ?? "");
  const [sort, setSort] = useState(String(c?.sort ?? 100));
  const [err, setErr] = useState<string | null>(null);
  const save = async () => {
    const body = { slug: slug.trim(), name, icon: icon.trim() || null, sort: Number(sort) || 0 };
    try {
      if (c) await api(`/admin/quiz/categories/${c.id}`, { method: "PATCH", body });
      else await api("/admin/quiz/categories", { body });
      onSaved();
    } catch (e) { setErr(errorText(e, t)); }
  };
  return (
    <Modal title={c ? t("common.edit") : t("quiz.admin.newCategory")} onClose={onClose}>
      <div className="stack">
        <Field label={t("quiz.admin.slug")}><input className="input" dir="ltr" value={slug} pattern="[a-z0-9_-]{1,40}" maxLength={40} onChange={(e) => setSlug(e.target.value.toLowerCase())} /></Field>
        {LANGS.map((l) => <Field key={l} label={`${t("quiz.admin.name")} · ${t(`quiz.lang.${l}`)}`}><input className="input" dir={l === "ar" ? "rtl" : "ltr"} maxLength={60} value={name[l]} onChange={(e) => setName({ ...name, [l]: e.target.value })} /></Field>)}
        <div className="row" style={{ gap: 8 }}>
          <Field label={t("quiz.admin.icon")}><input className="input" maxLength={8} value={icon} onChange={(e) => setIcon(e.target.value)} /></Field>
          <Field label={t("quiz.admin.sort")}><input className="input" type="number" min={0} max={10000} value={sort} onChange={(e) => setSort(e.target.value)} /></Field>
        </div>
        {err && <div className="alert alert-error">{err}</div>}
        <button className="btn btn-primary btn-block" disabled={!slug.trim() || !name.ar.trim()} onClick={save}>{t("common.save")}</button>
      </div>
    </Modal>
  );
}

function ImportTab() {
  const { t } = useI18n();
  const [text, setText] = useState("");
  const [approve, setApprove] = useState(false);
  const [res, setRes] = useState<{ inserted: number; duplicates: number; invalid: Array<{ index: number; error: string }> } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setErr(null); setRes(null);
    let items: unknown;
    try { items = JSON.parse(text); } catch { setErr(t("quiz.admin.invalidJson")); return; }
    if (!Array.isArray(items)) items = (items as { items?: unknown })?.items;
    if (!Array.isArray(items)) { setErr(t("quiz.admin.invalidJson")); return; }
    setBusy(true);
    try { setRes(await api("/admin/quiz/import", { body: { approve, items } })); }
    catch (e) { setErr(errorText(e, t)); }
    finally { setBusy(false); }
  };
  return (
    <div className="stack" style={{ maxWidth: 760 }}>
      <p className="small muted">{t("quiz.admin.importHint")}</p>
      <label className="btn btn-sm" style={{ alignSelf: "flex-start" }}><Icon name="upload" size={16} /> {t("quiz.admin.importFile")}
        <input type="file" accept="application/json,.json" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void f.text().then(setText); }} />
      </label>
      <textarea className="textarea" dir="ltr" rows={10} style={{ fontFamily: "monospace", fontSize: 12 }} value={text} onChange={(e) => setText(e.target.value)}
        placeholder='[{"category":"general","type":"mcq","difficulty":"easy","question":{"ar":"…","en":"…","fr":"…"},"answers":[{"ar":"…"},{"ar":"…"},{"ar":"…"},{"ar":"…"}],"correct":0}]' />
      <label className="row small" style={{ gap: 6 }}><input type="checkbox" checked={approve} onChange={(e) => setApprove(e.target.checked)} /> {t("quiz.admin.approveNow")}</label>
      {err && <div className="alert alert-error">{err}</div>}
      {res && (
        <div className="alert alert-success stack-1">
          <span>{t("quiz.admin.importResult", { inserted: res.inserted, duplicates: res.duplicates, invalid: res.invalid.length })}</span>
          {res.invalid.slice(0, 20).map((x) => <span key={x.index} className="xs">#{x.index + 1}: {t(`errors.${x.error}`)}</span>)}
        </div>
      )}
      <button className="btn btn-primary" disabled={busy || !text.trim()} onClick={run}>{busy ? t("common.loading") : t("quiz.admin.importRun")}</button>
    </div>
  );
}
