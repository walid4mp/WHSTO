import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api, ApiError } from "../lib/api";
import { errorText } from "../lib/errors";
import { useI18n } from "../lib/i18n";
import { fmtDate, fmtNum } from "../lib/format";
import { benefitKeys, loadPlans, usePlans, type Plan } from "../lib/plans";
import { txt } from "../lib/verification";
import { Async, Empty, Modal, Tabs, useAsync, useToast } from "../components/ui";
import { Icon } from "../components/Icon";
import { PlanBadge } from "../components/PlanBadge";

type Sub = { id: string; planKey: string; provider: string; status: "active" | "grace"; autoRenew: boolean; startedAt: string; currentPeriodEnd: string; graceUntil: string | null; plan: Plan | null };
type Ev = { id: string; action: string; planKey: string; coins: number | null; periodEnd: string | null; reason: string | null; createdAt: string };
type State = { subscription: Sub | null; limits: { storyDurationSec: number; storyStickers: number }; history: Ev[]; coins: number };
type Tab = "plans" | "mine" | "analytics";

/** الاشتراكات: الباقات، اشتراكي (التجديد والإيقاف والاستعادة والسجل)، والإحصائيات المتقدمة */
export default function Subscriptions() {
  const { t } = useI18n();
  const [params, setParams] = useSearchParams();
  const tab = (["plans", "mine", "analytics"].includes(params.get("tab") ?? "") ? params.get("tab") : "plans") as Tab;
  const setTab = (v: Tab) => setParams(v === "plans" ? {} : { tab: v }, { replace: true });
  const plans = usePlans();
  const st = useAsync(() => api<State>("/me/subscription"), []);
  return (
    <main className="page" data-testid="subs-page">
      <div className="page-head"><h1 className="h2">{t("subs.title")}</h1></div>
      <Tabs value={tab} onChange={setTab} items={[["plans", t("subs.plans")], ["mine", t("subs.mine")], ["analytics", t("subs.analytics")]]} />
      {tab === "plans" && <Async s={st}>{(s) => <PlansGrid plans={plans.items} state={s} onDone={() => { st.reload(); void loadPlans(true); }} />}</Async>}
      {tab === "mine" && <Async s={st}>{(s) => <MySub s={s} reload={st.reload} />}</Async>}
      {tab === "analytics" && <Analytics />}
    </main>
  );
}

function PlansGrid({ plans, state, onDone }: { plans: Plan[]; state: State; onDone: () => void }) {
  const { t, locale } = useI18n();
  const [pick, setPick] = useState<Plan | null>(null);
  const cur = state.subscription;
  if (plans.length === 0) return <Empty icon="star" title={t("common.empty")} />;
  return (
    <div className="stack">
      <div className="plans-grid" data-testid="plans-grid">
        {plans.map((p) => {
          const mine = cur?.planKey === p.key || (!cur && p.key === "free");
          return (
            <div key={p.key} className="card stack-1 plan-card" data-testid="plan-card" data-plan={p.key} style={{ borderColor: mine ? p.color : undefined, borderWidth: mine ? 2 : undefined }}>
              <div className="row between" style={{ gap: 8 }}>
                <span className="row" style={{ gap: 8 }}><PlanBadge plan={p.key === "free" ? null : p.key} size={24} /><b className="h3">{txt(p.name, locale)}</b></span>
                {mine && <span className="badge badge-success">{t("subs.current")}</span>}
              </div>
              {txt(p.description, locale) && <p className="small muted">{txt(p.description, locale)}</p>}
              {p.priceCoins != null && <div className="h3" style={{ color: p.color }}>{t("subs.perDays", { coins: fmtNum(p.priceCoins, locale), days: p.periodDays })}</div>}
              {p.key !== "free" && <div className="xs faint">{p.renewal === "auto" ? t("subs.autoR") : t("subs.manual")} · {t("subs.graceN", { n: p.graceDays })}</div>}
              <ul className="plan-benefits small" style={{ paddingInlineStart: 18, margin: 0 }}>
                {benefitKeys(p.benefits).map((k) => <li key={k}>{t(`subs.benefits.${k}`)}</li>)}
                {(p.benefits.custom ?? []).map((c, i) => txt(c, locale) && <li key={`c${i}`}>{txt(c, locale)}</li>)}
                <li>{t("subs.storyLimit", { sec: p.limits.storyDurationSec, n: p.limits.storyStickers })}</li>
              </ul>
              {p.purchasable && (
                <button className="btn btn-primary btn-sm" data-testid="plan-buy" onClick={() => setPick(p)}>
                  {cur?.planKey === p.key ? t("subs.renewNow") : cur ? t("subs.switchTo") : t("subs.subscribe")}
                </button>
              )}
            </div>
          );
        })}
      </div>
      <p className="xs faint"><Icon name="shield" size={12} /> {t("subs.policy")}</p>
      {pick && <Confirm plan={pick} state={state} onClose={() => setPick(null)} onDone={() => { setPick(null); onDone(); }} />}
    </div>
  );
}

function Confirm({ plan, state, onClose, onDone }: { plan: Plan; state: State; onClose: () => void; onDone: () => void }) {
  const { t, locale } = useI18n();
  const toast = useToast();
  // مفتاح واحد لكل نافذة تأكيد: الضغط المزدوج أو إعادة الإرسال بعد انقطاع لا يخصم مرتين
  const key = useMemo(() => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`), []);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const price = plan.priceCoins ?? 0;
  const short = state.coins < price;
  const buy = async () => {
    setBusy(true); setErr(null);
    try { await api("/subscriptions/purchase", { body: { planKey: plan.key, idempotencyKey: key } }); toast(t("subs.purchased")); onDone(); }
    catch (e) { setErr(errorText(e, t)); setBusy(false); }
  };
  return (
    <Modal title={t("subs.confirmTitle")} onClose={onClose}>
      <div className="stack" data-testid="plan-confirm">
        <div className="row" style={{ gap: 8 }}><PlanBadge plan={plan.key} size={28} /><b className="h3">{txt(plan.name, locale)}</b></div>
        <p>{t("subs.confirmBody", { coins: fmtNum(price, locale), balance: fmtNum(state.coins, locale) })}</p>
        {state.subscription && state.subscription.planKey !== plan.key && <p className="small muted">{t("subs.changeNote")}</p>}
        {state.subscription?.planKey === plan.key && <p className="small muted">{t("subs.renewNote")}</p>}
        {short && <div className="alert alert-warning">{t("subs.insufficient")} <Link to="/wallet">{t("subs.recharge")}</Link></div>}
        {err && <div className="alert alert-error" role="alert">{err}</div>}
        <button className="btn btn-primary btn-block" data-testid="plan-confirm-buy" disabled={busy || short} onClick={buy}>{busy ? t("common.loading") : t("common.confirm")}</button>
      </div>
    </Modal>
  );
}

function MySub({ s, reload }: { s: State; reload: () => void }) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const sub = s.subscription;
  const run = async (path: string, body: unknown, ok: string) => {
    setBusy(true);
    try { await api(path, { body }); toast(t(ok)); reload(); } catch (e) { toast(errorText(e, t)); } finally { setBusy(false); }
  };
  const actionLabel = (a: string) => { const v = t(`subs.actions.${a}`); return v === `subs.actions.${a}` ? a : v; };
  return (
    <div className="stack" data-testid="my-sub">
      {!sub ? <Empty icon="star" title={t("subs.none")} action={<Link className="btn btn-primary btn-sm" to="/subscriptions">{t("subs.plans")}</Link>} /> : (
        <div className="card stack-1">
          <div className="row between" style={{ gap: 8, flexWrap: "wrap" }}>
            <span className="row" style={{ gap: 8 }}><PlanBadge plan={sub.planKey} size={28} /><b className="h3">{sub.plan ? txt(sub.plan.name, locale) : sub.planKey}</b></span>
            <span className={`badge ${sub.status === "active" ? "badge-success" : "badge-warning"}`} data-testid="sub-status">{t(`subs.status.${sub.status}`)}</span>
          </div>
          {sub.status === "grace" && sub.graceUntil && <div className="alert alert-warning">{t("subs.graceWarn", { date: fmtDate(sub.graceUntil, locale) })} <Link to="/wallet">{t("subs.recharge")}</Link></div>}
          <p className="small">{sub.autoRenew ? t("subs.renewsOn", { date: fmtDate(sub.currentPeriodEnd, locale) }) : t("subs.endsOn", { date: fmtDate(sub.currentPeriodEnd, locale) })}</p>
          {sub.provider === "admin" && <p className="xs faint">{t("subs.byAdmin")}</p>}
          <p className="xs faint">{t("subs.storyLimit", { sec: s.limits.storyDurationSec, n: s.limits.storyStickers })}</p>
          <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
            {sub.provider === "coins" && sub.plan?.renewal === "auto" && (sub.autoRenew
              ? <button className="btn btn-ghost btn-sm" data-testid="sub-stop" disabled={busy} onClick={() => run("/subscriptions/renewal", { autoRenew: false }, "subs.stopped")}>{t("subs.stopRenew")}</button>
              : <button className="btn btn-primary btn-sm" data-testid="sub-resume" disabled={busy || !sub.plan?.purchasable} onClick={() => run("/subscriptions/renewal", { autoRenew: true }, "subs.resumed")}>{t("subs.resumeRenew")}</button>)}
          </div>
        </div>
      )}
      <button className="btn btn-ghost btn-sm" style={{ alignSelf: "flex-start" }} data-testid="sub-restore" disabled={busy} onClick={() => run("/subscriptions/restore", {}, "subs.restored")}><Icon name="refresh" size={14} /> {t("subs.restore")}</button>
      <h2 className="h3">{t("subs.history")}</h2>
      {s.history.length === 0 ? <p className="small muted">{t("common.empty")}</p> : (
        <div className="table-wrap"><table className="table" data-testid="sub-history"><thead><tr><th>{t("common.date")}</th><th>{t("common.status")}</th><th>{t("wallet.coins")}</th><th>{t("subs.admin.ends")}</th></tr></thead>
          <tbody>{s.history.map((e) => <tr key={e.id}><td className="small">{fmtDate(e.createdAt, locale)}</td><td>{actionLabel(e.action)} <PlanBadge plan={e.planKey} size={14} /></td>
            <td dir="ltr">{e.coins ? (e.coins > 0 ? `-${fmtNum(e.coins, locale)}` : `+${fmtNum(-e.coins, locale)}`) : "—"}</td><td className="small">{e.periodEnd ? fmtDate(e.periodEnd, locale) : "—"}</td></tr>)}</tbody></table></div>
      )}
    </div>
  );
}

type An = { days: number; totals: Record<string, number>; daily: Array<{ day: string; views: number; completed: number }>; top: Array<{ id: string; type: string; body: string; views: number; likes: number; comments: number; shares: number; createdAt: string }> };
function Analytics() {
  const { t, locale } = useI18n();
  const [days, setDays] = useState<7 | 30 | 90>(30);
  // الحساب بلا باقة تمنح الإحصائيات: حالة "مقفلة" صريحة (لا null، حتى لا تُعرض كتحميل)
  const a = useAsync(() => api<An>("/me/analytics", { query: { days: String(days) } }).then((d) => ({ locked: false as const, d })).catch((e) => { if (e instanceof ApiError && e.code === "plan_required") return { locked: true as const, d: null }; throw e; }), [days]);
  return (
    <div className="stack" data-testid="analytics">
      <Tabs value={String(days) as "7" | "30" | "90"} onChange={(v) => setDays(Number(v) as 7 | 30 | 90)} items={[["7", t("subs.a.d7")], ["30", t("subs.a.d30")], ["90", t("subs.a.d90")]]} />
      <Async s={a}>{({ d }) => !d ? (
        <Empty icon="lock" title={t("subs.a.locked")} action={<Link className="btn btn-primary btn-sm" to="/subscriptions">{t("subs.plans")}</Link>} />
      ) : (
        <div className="stack">
          <div className="grid-3">
            {([["views", "views"], ["likes", "likes"], ["comments", "comments"], ["shares", "shares"], ["followersGained", "followersGained"], ["posts", "posts"]] as const).map(([k, l]) => (
              <div key={k} className="stat"><div className="l">{t(`subs.a.${l}`)}</div><div className="v">{fmtNum(d.totals[k] ?? 0, locale)}</div></div>
            ))}
            <div className="stat"><div className="l">{t("subs.a.engagement")}</div><div className="v" dir="ltr">{d.totals.engagementRate ?? 0}%</div></div>
          </div>
          <h2 className="h3">{t("subs.a.daily")}</h2>
          {d.daily.length === 0 ? <p className="small muted">{t("subs.a.noData")}</p> : (() => {
            const max = Math.max(1, ...d.daily.map((x) => x.views));
            return <div className="row" style={{ alignItems: "flex-end", gap: 3, height: 120 }} role="img" aria-label={t("subs.a.daily")}>
              {d.daily.map((x) => <div key={x.day} title={`${fmtDate(x.day, locale)} · ${x.views}`} style={{ flex: 1, minWidth: 3, height: `${(x.views / max) * 100}%`, background: "var(--primary)", borderRadius: 3 }} />)}
            </div>;
          })()}
          <h2 className="h3">{t("subs.a.top")}</h2>
          {d.top.length === 0 ? <p className="small muted">{t("subs.a.noData")}</p> : d.top.map((p) => (
            <Link key={p.id} to={`/post/${p.id}`} className="card row between" style={{ gap: 8 }}>
              <span className="ellipsis small">{p.body || p.type}</span>
              <span className="xs faint row" style={{ gap: 8, flexShrink: 0 }}><span>{fmtNum(p.views, locale)} {t("subs.a.views")}</span><span>{fmtNum(p.likes, locale)} {t("subs.a.likes")}</span></span>
            </Link>
          ))}
        </div>
      )}</Async>
    </div>
  );
}
