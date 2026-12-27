import { useState } from "react";
import { api } from "../../lib/api";
import { errorText } from "../../lib/errors";
import { useI18n } from "../../lib/i18n";
import { fmtDate, fmtNum } from "../../lib/format";
import { Async, Field, Tabs, useAsync, useToast } from "../../components/ui";
import { Icon } from "../../components/Icon";
import { Head } from "./shared";

type Kind = "user" | "post" | "story";
type Target = { type: Kind; id: string; metric: string; real: number; boost: number; shown: number; title: string };
type Log = { id: number; targetType: string; targetId: string; createdAt: string; actor: { username: string } | null; before: { boost: number; shown: number } | null; after: { boost: number; shown: number; reason: string; metric: string } | null };

/**
 * تعديل الأرقام المعروضة (المتابعون، مشاهدات المنشور/الريلز، مشاهدات القصة) — للمشرف الأعلى فقط.
 * الإضافة منفصلة عن العدد الحقيقي، ومسجّلة في سجل التدقيق مع السبب، ويمكن إزالتها في أي وقت.
 */
export default function BoostsAdmin() {
  const { t, locale } = useI18n();
  const toast = useToast();
  const [type, setType] = useState<Kind>("user");
  const [metric, setMetric] = useState<"followers" | "following" | "posts" | "points">("followers");
  const [ref, setRef] = useState("");
  const [target, setTarget] = useState<Target | null>(null);
  const [mode, setMode] = useState<"add" | "set">("add");
  const [value, setValue] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const log = useAsync(() => api<{ items: Log[] }>("/admin/boosts/log"), []);

  const find = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!ref.trim()) return;
    setBusy(true); setTarget(null);
    try { setTarget((await api<{ target: Target }>("/admin/boosts/target", { query: { type, id: ref.trim(), metric: type === "user" ? metric : undefined } })).target); }
    catch (x) { toast(errorText(x, t)); } finally { setBusy(false); }
  };
  const apply = async (m: "add" | "set", v: number) => {
    if (!target) return;
    if (reason.trim().length < 3) { toast(t("boosts.reason")); return; }
    setBusy(true);
    try {
      const r = await api<{ target: Target }>("/admin/boosts", { body: { type: target.type, id: target.id, metric: target.type === "user" ? metric : undefined, mode: m, value: v, reason: reason.trim() } });
      setTarget(r.target); setValue(""); setReason(""); toast(t("boosts.applied")); log.reload();
    } catch (x) { toast(errorText(x, t)); } finally { setBusy(false); }
  };
  const n = Number(value);
  // «تعيين» يقبل قيمة سالبة لتصحيح عدّاد مُضخَّم (الخادم يمنع أن يصبح المعروض سالباً)
  const valid = value.trim() !== "" && Number.isInteger(n) && (mode === "set" ? target ? target.real + n >= 0 : n >= 0 : n !== 0);
  return (
    <div className="stack">
      <Head title={t("boosts.title")} />
      <div className="alert alert-info small">{t("boosts.note")}</div>
      <form className="card stack-1" onSubmit={find}>
        <Tabs value={type} onChange={(v) => { setType(v); setTarget(null); }} items={[["user", t("boosts.user")], ["post", t("boosts.post")], ["story", t("boosts.story")]]} />
        {type === "user" && <select className="input" value={metric} onChange={(e) => { setMetric(e.target.value as typeof metric); setTarget(null); }} aria-label={t("sadm.metric")} data-testid="boost-metric">
          {(["followers", "following", "posts", "points"] as const).map((m) => <option key={m} value={m}>{t(`sadm.m.${m}`)}</option>)}</select>}
        <div className="row">
          <input className="input grow" value={ref} onChange={(e) => setRef(e.target.value)} placeholder={t("boosts.target")} aria-label={t("boosts.target")} data-testid="boost-ref" />
          <button className="btn btn-primary" disabled={busy || !ref.trim()} data-testid="boost-find"><Icon name="search" size={16} /> {t("boosts.find")}</button>
        </div>
      </form>
      {target && (
        <div className="card stack-1" data-testid="boost-target">
          <b className="ellipsis" dir="auto">{target.title}</b>
          <div className="grid-3" style={{ gap: 8 }}>
            <div className="stat"><span className="xs muted">{t("boosts.real")}</span><b data-testid="boost-real">{fmtNum(target.real, locale)}</b></div>
            <div className="stat"><span className="xs muted">{t("boosts.boost")}</span><b data-testid="boost-boost">{fmtNum(target.boost, locale)}</b></div>
            <div className="stat"><span className="xs muted">{t("boosts.shown")}</span><b data-testid="boost-shown">{fmtNum(target.shown, locale)}</b></div>
          </div>
          <Tabs value={mode} onChange={setMode} items={[["add", t("boosts.add")], ["set", t("boosts.set")]]} />
          <Field label={t("boosts.value")}><input className="input" type="number" inputMode="numeric" step={1} min={mode === "set" && target ? -target.real : undefined} value={value} onChange={(e) => setValue(e.target.value)} data-testid="boost-value" /></Field>
          <Field label={t("boosts.reason")}><input className="input" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="boost-reason" /></Field>
          <div className="row">
            <button type="button" className="btn btn-primary grow" disabled={busy || !valid || reason.trim().length < 3} onClick={() => apply(mode, n)} data-testid="boost-apply">{t("boosts.apply")}</button>
            {target.boost !== 0 && <button type="button" className="btn btn-ghost" disabled={busy || reason.trim().length < 3} onClick={() => apply("set", 0)} data-testid="boost-reset">{t("boosts.reset")}</button>}
          </div>
        </div>
      )}
      <div className="card stack-1">
        <b>{t("boosts.log")}</b>
        <Async s={log}>{(d) => d.items.length === 0 ? <div className="muted small">{t("boosts.empty")}</div> : (
          <div className="table-wrap"><table className="table small" data-testid="boost-log">
            <thead><tr><th>{t("common.date")}</th><th>{t("common.status")}</th><th>{t("boosts.before")}</th><th>{t("boosts.after")}</th><th>{t("common.reason")}</th><th>{t("boosts.by")}</th></tr></thead>
            <tbody>{d.items.map((l) => (
              <tr key={l.id}><td>{fmtDate(l.createdAt, locale)}</td><td>{t(`boosts.${l.targetType}`)}{l.after?.metric && l.targetType === "user" ? ` · ${t(`sadm.m.${l.after.metric}`)}` : ""}<div className="xs faint">{l.targetId.slice(0, 8)}</div></td>
                <td>{l.before ? `+${fmtNum(l.before.boost, locale)}` : "—"}</td><td>{l.after ? `+${fmtNum(l.after.boost, locale)} → ${fmtNum(l.after.shown, locale)}` : "—"}</td>
                <td dir="auto">{l.after?.reason}</td><td>{l.actor ? `@${l.actor.username}` : "—"}</td></tr>))}</tbody>
          </table></div>
        )}</Async>
      </div>
    </div>
  );
}
