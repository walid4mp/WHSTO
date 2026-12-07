import { useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../lib/api";
import { errorText } from "../lib/errors";
import { useI18n } from "../lib/i18n";
import { fmtDate, fmtMoney, fmtNum } from "../lib/format";
import { Async, Field, Modal, useAsync, useToast } from "../components/ui";
import { Icon } from "../components/Icon";

type Check = { value: number | boolean; required: number | boolean; ok: boolean };
type Dash = {
  creator: { status: string; category: string; subscriptionPriceCoins: number | null; kycStatus: string; payoutEligible: boolean } | null;
  periodDays: number; followersGained: Array<{ day: string; n: number }>;
  content: { posts: number; views: string; likes: string; comments: string; shares: string };
  gifts: Array<{ day: string; diamonds: string; n: number }>; subscriptions: { active: number; total: number };
  topPosts: Array<{ id: string; body: string | null; views: number; likes: number; comments: number; type: string }>;
  earnings: { diamonds: number; estimatedUsd: number; payoutMinimumDiamonds: number; payoutEligible: boolean };
  payouts: Array<{ id: string; diamonds: number; amountCents: number; status: string; createdAt: string; rejectionReason?: string | null }>;
};

export default function Creator() {
  const { t, locale } = useI18n();
  const toast = useToast();
  const [days, setDays] = useState(28);
  const dash = useAsync(() => api<Dash>("/creator/dashboard", { query: { days: String(days) } }), [days]);
  const elig = useAsync(() => api<{ eligible: boolean; checks: Record<string, Check> }>("/creator/eligibility"), []);
  const [category, setCategory] = useState("");
  const [payout, setPayout] = useState(false);
  const apply = async () => {
    if (category.trim().length < 2) return toast(t("common.required"));
    try { await api("/creator/apply", { body: { category: category.trim() } }); dash.reload(); } catch (x) { toast(errorText(x, t)); }
  };
  const sum = (arr: Array<Record<string, unknown>>, k: string) => arr.reduce((a, r) => a + Number(r[k] ?? 0), 0);
  return (
    <main className="page page-wide">
      <div className="page-head"><h1 className="h2">{t("creator.title")}</h1>
        <div className="row">{[7, 28, 90].map((d) => <button key={d} className={`chip ${days === d ? "active" : ""}`} onClick={() => setDays(d)}>{d} {t("creator.days")}</button>)}</div>
      </div>
      <Async s={dash}>{(d) => (
        <div className="stack">
          {!d.creator && (
            <div className="card stack">
              <h2 className="h3">{t("creator.eligibility")}</h2>
              <Async s={elig}>{(e) => (
                <div className="stack-1">
                  {Object.entries(e.checks).map(([k, c]) => (
                    <div key={k} className="row between small"><span className="row"><Icon name={c.ok ? "check" : "x"} size={16} /> {t(`creator.checks.${k}`)}</span><span className={c.ok ? "" : "muted"}>{typeof c.value === "boolean" ? (c.value ? t("common.yes") : t("common.no")) : `${fmtNum(c.value, locale)} / ${typeof c.required === "number" ? fmtNum(c.required, locale) : ""}`}</span></div>
                  ))}
                  <div className={`alert ${e.eligible ? "alert-success" : "alert-info"}`}>{e.eligible ? t("creator.eligible") : t("creator.notEligible")}</div>
                  {e.eligible && <div className="row"><input className="input grow" maxLength={40} placeholder={t("creator.category")} value={category} onChange={(x) => setCategory(x.target.value)} /><button className="btn btn-primary" onClick={apply}>{t("creator.apply")}</button></div>}
                </div>
              )}</Async>
            </div>
          )}
          <div className="grid-3">
            <div className="stat"><div className="l">{t("creator.followersGained")}</div><div className="v">{fmtNum(sum(d.followersGained, "n"), locale)}</div></div>
            <div className="stat"><div className="l">{t("creator.views")}</div><div className="v">{fmtNum(d.content.views, locale)}</div></div>
            <div className="stat"><div className="l">{t("creator.likes")}</div><div className="v">{fmtNum(d.content.likes, locale)}</div></div>
            <div className="stat"><div className="l">{t("creator.subscribers")}</div><div className="v">{fmtNum(d.subscriptions.active, locale)}</div></div>
            <div className="stat"><div className="l">{t("wallet.diamonds")}</div><div className="v">{fmtNum(d.earnings.diamonds, locale)}</div><div className="xs faint">≈ {fmtMoney(Math.round(d.earnings.estimatedUsd * 100), "USD", locale)}</div></div>
          </div>
          <div className="card stack-1">
            <b className="small">{t("creator.followersGained")}</b>
            {d.followersGained.length === 0 ? <p className="small faint">{t("common.empty")}</p> : (() => { const max = Math.max(...d.followersGained.map((x) => x.n), 1); return <div className="bars" role="img" aria-label={t("creator.followersGained")}>{d.followersGained.map((x) => <i key={x.day} title={`${x.day}: ${x.n}`} style={{ height: `${(x.n / max) * 100}%` }} />)}</div>; })()}
          </div>
          <div className="card stack-1">
            <b className="small">{t("creator.topPosts")}</b>
            {d.topPosts.length === 0 ? <p className="small faint">{t("common.empty")}</p> : d.topPosts.map((p) => (
              <Link key={p.id} to={`/post/${p.id}`} className="row between small" style={{ color: "inherit" }}><span className="ellipsis grow">{p.body || p.type}</span><span className="muted row"><Icon name="eye" size={14} /> {fmtNum(p.views, locale)} <Icon name="heart" size={14} /> {fmtNum(p.likes, locale)}</span></Link>
            ))}
          </div>
          {d.creator && (
            <div className="card stack-1">
              <div className="row between"><b className="small">{t("creator.earnings")}</b><button className="btn btn-primary btn-sm" disabled={!d.earnings.payoutEligible || d.earnings.diamonds < d.earnings.payoutMinimumDiamonds} onClick={() => setPayout(true)}>{t("creator.payout")}</button></div>
              {!d.earnings.payoutEligible && <p className="xs muted">{t("creator.kycNeeded")}</p>}
              <p className="xs faint">{t("creator.payoutMin", { n: fmtNum(d.earnings.payoutMinimumDiamonds, locale) })}</p>
              {d.payouts.map((p) => <div key={p.id} className="row between small"><span>{fmtDate(p.createdAt, locale)}</span><span>{fmtNum(p.diamonds, locale)} · {fmtMoney(p.amountCents, "USD", locale)}</span><span className="badge">{p.status}</span></div>)}
            </div>
          )}
          {d.creator && <SubscriptionPrice current={d.creator.subscriptionPriceCoins} onSaved={dash.reload} />}
          {payout && <PayoutModal max={d.earnings.diamonds} min={d.earnings.payoutMinimumDiamonds} onClose={() => setPayout(false)} onDone={() => { setPayout(false); dash.reload(); }} />}
        </div>
      )}</Async>
    </main>
  );
}

function SubscriptionPrice({ current, onSaved }: { current: number | null; onSaved: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [v, setV] = useState(current ? String(current) : "");
  const save = async () => {
    const n = v ? Number(v) : null;
    if (n !== null && (!Number.isInteger(n) || n < 50)) return toast(t("errors.validation_error"));
    try { await api("/creator/settings", { method: "PATCH", body: { subscriptionPriceCoins: n } }); toast(t("common.saved")); onSaved(); } catch (x) { toast(errorText(x, t)); }
  };
  return (
    <div className="card stack-1">
      <b className="small">{t("creator.subscriptionPrice")}</b>
      <div className="row"><input className="input grow" type="number" min={50} inputMode="numeric" value={v} onChange={(e) => setV(e.target.value)} placeholder="—" /><button className="btn btn-ghost" onClick={save}>{t("common.save")}</button></div>
      <p className="xs faint">{t("creator.subscriptionHint")}</p>
    </div>
  );
}

function PayoutModal({ max, min, onClose, onDone }: { max: number; min: number; onClose: () => void; onDone: () => void }) {
  const { t } = useI18n();
  const [diamonds, setDiamonds] = useState(String(max));
  const [type, setType] = useState<"bank_transfer" | "paypal">("bank_transfer");
  const [account, setAccount] = useState("");
  const [holder, setHolder] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const n = Number(diamonds);
    if (!Number.isInteger(n) || n < min || n > max || !account.trim() || !holder.trim()) return setErr(t("errors.validation_error"));
    setBusy(true); setErr(null);
    try { await api("/creator/payouts", { body: { diamonds: n, method: { type, details: { account: account.trim(), holder: holder.trim() } } } }); onDone(); }
    catch (x) { setErr(errorText(x, t)); setBusy(false); }
  };
  return (
    <Modal title={t("creator.payout")} onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <Field label={t("wallet.diamonds")} hint={`${min} – ${max}`}><input className="input" type="number" min={min} max={max} value={diamonds} onChange={(e) => setDiamonds(e.target.value)} /></Field>
        <div className="row">{(["bank_transfer", "paypal"] as const).map((k) => <button type="button" key={k} className={`chip ${type === k ? "active" : ""}`} onClick={() => setType(k)}>{t(`creator.methods.${k}`)}</button>)}</div>
        <Field label={type === "paypal" ? "PayPal email" : "IBAN"}><input className="input" dir="ltr" maxLength={200} value={account} onChange={(e) => setAccount(e.target.value)} /></Field>
        <Field label={t("creator.holder")}><input className="input" maxLength={200} value={holder} onChange={(e) => setHolder(e.target.value)} /></Field>
        <p className="xs faint">{t("creator.payoutReview")}</p>
        {err && <div className="alert alert-error">{err}</div>}
        <button className="btn btn-primary btn-block" disabled={busy}>{busy ? t("common.loading") : t("common.confirm")}</button>
      </form>
    </Modal>
  );
}
