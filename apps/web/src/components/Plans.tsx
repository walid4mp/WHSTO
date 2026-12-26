import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { errorText } from "../lib/errors";
import { fmtDay, fmtMoney } from "../lib/format";
import { useI18n } from "../lib/i18n";
import { BENEFIT_KEYS, loadVerificationTypes, txt, useVerificationTypes } from "../lib/verification";
import { Icon } from "./Icon";
import { Modal, Verified, useAsync } from "./ui";

export type SubState = {
  paymentsReady: boolean; trialAvailable: boolean;
  subscription: { type: string; status: string; interval: "month" | "year"; amountCents: number; currentPeriodEnd: string | null; trialEnd: string | null; cancelAtPeriodEnd: boolean } | null;
};

/** باقات التوثيق بالدولار: الاشتراك عبر صفحة Stripe، وحالة الاشتراك الحالي مع إيقاف التجديد أو استئنافه */
export function PlansCard({ verified }: { verified: boolean }) {
  const { t, locale } = useI18n();
  const plans = useVerificationTypes().filter((x) => x.priceCents);
  const s = useAsync(() => api<SubState>("/verification/subscription"), []);
  const [interval, setInt] = useState<"month" | "year">("month");
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const money = (c: number) => fmtMoney(c, "USD", locale);
  const run = async (k: string, fn: () => Promise<void>) => { setErr(null); setBusy(k); try { await fn(); } catch (x) { setErr(errorText(x, t)); } finally { setBusy(null); } };
  const subscribe = (type: string) => run(type, async () => { const r = await api<{ checkoutUrl: string }>("/verification/subscribe", { body: { type, interval } }); window.location.href = r.checkoutUrl; });
  const renewal = (autoRenew: boolean) => run("renewal", async () => {
    if (!autoRenew && !window.confirm(t("plan.stopConfirm"))) return;
    await api("/verification/subscription/renewal", { body: { autoRenew } }); s.reload();
  });
  if (!plans.length || !s.data) return null;
  const { subscription: sub, paymentsReady, trialAvailable } = s.data;
  return (
    <section className="stack" data-testid="plans">
      <h2 className="h3" style={{ margin: 0 }}>{t("plan.title")}</h2>
      {err && <div className="alert alert-error small">{err}</div>}
      {sub && <div className="card stack-1" data-testid="plan-current" data-status={sub.status}>
        <div className="row" style={{ gap: 10 }}><Verified type={sub.type} size={28} /><b>{txt(plans.find((p) => p.key === sub.type)?.name, locale) || sub.type}</b></div>
        <span className="small">{sub.status === "past_due" ? t("plan.pastDue")
          : sub.cancelAtPeriodEnd ? t("plan.ending", { date: sub.currentPeriodEnd ? fmtDay(sub.currentPeriodEnd, locale) : "" })
          : t(sub.status === "trialing" ? "plan.trialing" : "plan.active", { date: sub.currentPeriodEnd ? fmtDay(sub.currentPeriodEnd, locale) : "", p: money(sub.amountCents) })}</span>
        <button className="btn btn-ghost btn-sm" style={{ justifySelf: "start" }} disabled={!!busy} data-testid="plan-renewal" onClick={() => renewal(sub.cancelAtPeriodEnd)}>{t(sub.cancelAtPeriodEnd ? "plan.resume" : "plan.stop")}</button>
      </div>}
      {!sub && <>
        {!paymentsReady && <div className="alert alert-info small" data-testid="plan-soon">{t("plan.soon")}</div>}
        {verified && <div className="alert alert-info small">{t("plan.haveBadge")}</div>}
        <div className="row wrap" role="radiogroup" aria-label={t("plan.title")}>{(["month", "year"] as const).map((k) => <button key={k} type="button" role="radio" aria-checked={interval === k} className={`chip${interval === k ? " active" : ""}`} onClick={() => setInt(k)} data-testid={`plan-${k}`}>{t(`plan.${k}`)}</button>)}</div>
        <div className="plan-grid">{plans.map((p) => {
          const cents = p.priceCents! * (interval === "year" ? 10 : 1), price = t(interval === "year" ? "plan.perYear" : "plan.perMonth", { p: money(cents) });
          const trial = trialAvailable && p.trialDays ? p.trialDays : 0;
          return (
            <div key={p.key} className="card stack-1" data-testid={`plan-card-${p.key}`} style={{ borderColor: p.color, background: `linear-gradient(135deg, ${p.color}22, transparent 60%)`, alignContent: "start" }}>
              <div className="row between" style={{ gap: 8 }}><span className="row" style={{ gap: 8 }}><Verified type={p.key} size={26} /><b>{txt(p.name, locale)}</b></span>{trial > 0 && <span className="badge badge-gold">{t("plan.trial", { n: trial })}</span>}</div>
              <span className="h3" style={{ margin: 0 }}>{price}</span>
              <p className="small muted" style={{ margin: 0 }}>{txt(p.description, locale)}</p>
              {BENEFIT_KEYS.filter((k) => p.benefits[k]).map((k) => <span key={k} className="row small" style={{ gap: 8 }}><Icon name="check" size={16} />{t(`verif.b.${k}`)}</span>)}
              <p className="xs muted" style={{ margin: 0 }}>{trial ? t("plan.trialTerms", { n: trial, p: price }) : t("plan.terms", { p: price })}</p>
              <button className="btn btn-primary" disabled={!paymentsReady || verified || !!busy} data-testid={`plan-buy-${p.key}`} onClick={() => subscribe(p.key)}>{busy === p.key ? t("common.loading") : trial ? t("plan.startTrial", { n: trial }) : t("plan.subscribe")}</button>
            </div>
          );
        })}</div>
        <p className="xs muted" style={{ margin: 0 }}>{t("plan.secure")} {t("plan.waiting")}</p>
      </>}
    </section>
  );
}

const SEEN = "whsto.trialPrompt", EVERY_MS = 24 * 3600_000;
/** عرض التجربة المجانية لغير الموثّقين، مرة كل يوم، ولا يظهر إلا عندما يكون الدفع مفعّلاً والتجربة متاحة للحساب */
export function TrialPrompt() {
  const { t, locale } = useI18n();
  const { user } = useAuth();
  const nav = useNavigate();
  const [plan, setPlan] = useState<{ days: number; price: string; key: string } | null>(null);
  const ok = !!user && !user.verifiedType && (user.emailVerified || user.phoneVerified);
  useEffect(() => {
    if (!ok || Date.now() - Number(localStorage.getItem(SEEN) ?? 0) < EVERY_MS) return;
    let dead = false;
    const h = setTimeout(async () => {
      try {
        const [st, types] = await Promise.all([api<SubState>("/verification/subscription"), loadVerificationTypes()]);
        const p = types.find((x) => x.priceCents && x.trialDays);
        if (dead || !p || !st.paymentsReady || !st.trialAvailable || st.subscription) return;
        localStorage.setItem(SEEN, String(Date.now()));
        setPlan({ days: p.trialDays!, price: t("plan.perMonth", { p: fmtMoney(p.priceCents!, "USD", locale) }), key: p.key });
      } catch { /* العرض اختياري */ }
    }, 4000);
    return () => { dead = true; clearTimeout(h); };
  }, [ok]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!plan) return null;
  return (
    <Modal title={t("plan.promptTitle", { n: plan.days })} onClose={() => setPlan(null)}>
      <div className="stack" data-testid="trial-prompt">
        <div className="row" style={{ justifyContent: "center" }}><Verified type={plan.key} size={56} /></div>
        <p style={{ margin: 0 }}>{t("plan.trialTerms", { n: plan.days, p: plan.price })}</p>
        <div className="row" style={{ gap: 8 }}><button className="btn btn-primary grow" onClick={() => { setPlan(null); nav("/settings/verification"); }}>{t("plan.startTrial", { n: plan.days })}</button><button className="btn btn-ghost" onClick={() => setPlan(null)} data-testid="trial-later">{t("plan.later")}</button></div>
      </div>
    </Modal>
  );
}
