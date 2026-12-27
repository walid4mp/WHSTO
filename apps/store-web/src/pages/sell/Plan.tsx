import { useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { can, endpoints as E, formatMoney, PLAN_MONTHS, type MerchantStore, type Plan as PlanT, type StorePlan } from "@whsto/store-api";
import { dateOnly, daysLeft, join, pick, planDue, planPerks, planTotal, type Months } from "@whsto/store-shared";
import { store } from "../../lib/api";
import { useT } from "../../lib/i18n";
import { useAction, useLoad } from "../../lib/util";
import { Dialog, ErrorNote, Input, Load, onSubmit, Submit, useToast } from "../../ui";
import type { Panel } from "./Manage";

export default function Plan({ s, set, locked }: Panel) {
  const { t, lang } = useT(), toast = useToast(), l = useLoad(`plan${s.id}`, () => store.call(E.storePlan, { params: { storeId: s.id } })), [months, setMonths] = useState<Months>(1), [pay, setPay] = useState<PlanT>(), owner = can(s.role, "store.money");
  return <Load of={l}>{(d) => {
    if (!d.enabled) return <p>{t("plan.free_now")}</p>;
    const c = d.current, wait = d.requests.some((r) => r.status === "pending"), buy = owner && !wait && !locked;
    return <div className="planpage">
      {c && <section className="panel mineplan"><h2>{t("plan.current", { plan: pick(c.plan.name, lang) })}</h2>{!c.locked && <p>{t("plan.until", { date: dateOnly(c.until, lang), n: daysLeft(c.until) })}</p>}
        <Used label={t("plan.used_products", { n: d.usage.products, max: c.plan.maxProducts })} v={d.usage.products / c.plan.maxProducts} /><Used label={t("plan.used_members", { n: d.usage.members, max: c.plan.maxMembers })} v={d.usage.members / c.plan.maxMembers} /></section>}
      {wait && <p className="note" role="status">{t("plan.waiting")}</p>}{!owner && <p className="dim">{t("plan.ask_owner")}</p>}
      {d.plans.length > 0 && <><div className="bar"><h2>{t("plan.choose")}</h2><Months value={months} onChange={setMonths} /></div>
        <ul className="plans">{d.plans.map((p) => <li key={p.id} className="panel"><h3>{pick(p.name, lang)}</h3><p className="cost"><b>{formatMoney(planTotal(p, months), lang)}</b> <span className="dim">{t(`plan.months_${months}`)}</span></p>
          <ul>{planPerks(t, p, lang).map((x) => <li key={x.text} className={x.on ? "" : "no"}>{x.text}{!x.on && <span className="sr"> ({t("plan.not_in")})</span>}</li>)}</ul>{buy && <button className="btn main" onClick={() => setPay(p)}>{t("plan.pick", { plan: pick(p.name, lang) })}</button>}</li>)}</ul><p className="dim">{t("plan.keep")}</p></>}
      {d.requests.length > 0 && <><h2>{t("plan.history")}</h2><ul className="lines">{d.requests.map((r) => <li key={r.id}><div><b>{join([pick(r.plan.name, lang), t(`plan.months_${r.months as Months}`)], lang)}</b><span className={r.status === "approved" ? "tag active" : r.status === "rejected" ? "tag bad" : "tag"}>{t(`plan.st.${r.status}`)}</span><p className="dim">{join([formatMoney(r.amount, lang), r.reference, dateOnly(r.createdAt, lang)], lang)}</p>{r.reply && <p>{r.reply}</p>}</div></li>)}</ul></>}
      {pay && <Pay s={s} p={pay} months={months} info={d.payInfo} close={() => setPay(undefined)} done={(x) => { l.set(x); setPay(undefined); toast(t("plan.sent")); if (x.current) set({ ...s, planLocked: x.current.locked, planUntil: x.current.until }); }} />}
    </div>;
  }}</Load>;
}
function Months({ value, onChange }: { value: Months; onChange(m: Months): void }) {
  const { t } = useT();
  return <div className="seg" role="group" aria-label={t("stats.range")}>{PLAN_MONTHS.map((m) => <button key={m} type="button" aria-pressed={value === m} onClick={() => onChange(m)}>{t(`plan.months_${m}`)}</button>)}</div>;
}
const Used = ({ label, v }: { label: string; v: number }) => <div className="used"><span>{label}</span><i aria-hidden="true"><b className={v >= 1 ? "full" : ""} style={{ width: `${Math.min(100, v * 100)}%` }} /></i></div>;
function Pay({ s, p, months, info, close, done }: { s: MerchantStore; p: PlanT; months: Months; info: string; close(): void; done(d: StorePlan): void }) {
  const { t, lang } = useT(), [reference, setRef] = useState(""), total = planTotal(p, months), name = pick(p.name, lang);
  const go = useAction(async () => done(await store.call(E.requestPlan, { params: { storeId: s.id }, body: { planId: p.id, months, total: total.amount, reference } })));
  return <Dialog title={t("plan.pay_title", { plan: name })} onClose={close}><form className="form" onSubmit={onSubmit(go.run)}><p>{t("plan.pay_step", { total: formatMoney(total, lang) })}</p><p className="payinfo" dir="auto">{info}</p>
    <Input label={t("plan.reference")} hint={t("plan.reference_hint")} dir="ltr" autoComplete="off" minLength={3} maxLength={80} value={reference} onText={setRef} /><ErrorNote error={go.error} /><Submit busy={go.busy}>{t("plan.send")}</Submit></form></Dialog>;
}
/** يظهر في كل صفحات الإدارة حين يقترب الموعد أو ينتهي */
export function PlanNotice({ s }: { s: MerchantStore }) { return planDue(s) ? <Due s={s} /> : null; }
function Due({ s }: { s: MerchantStore }) {
  const { t, lang } = useT(), { pathname } = useLocation(), c = useLoad(`due${s.id}${s.planUntil}`, () => store.call(E.storePlan, { params: { storeId: s.id } })).data?.current;
  return c && (c.locked || daysLeft(c.until) <= 7) ? <p className={c.locked ? "note bad" : "note"}>{c.locked ? t("plan.locked") : t("plan.ending", { date: dateOnly(c.until, lang) })} {!pathname.endsWith("/plan") && <Link to={`/sell/${s.id}/plan`}>{t("plan.renew")}</Link>}</p> : null;
}
