import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { errorText } from "../lib/errors";
import { useI18n } from "../lib/i18n";
import { fmtDay, fmtMoney, fmtNum } from "../lib/format";
import { Async, Empty, Field, Modal, Tabs, useAsync, useToast } from "../components/ui";
import { Icon } from "../components/Icon";
import { siteUrl } from "../lib/base";

type Metrics = { impressions: number; reach: number; clicks: number; ctr: number; spent: number; budget: number };
type Campaign = { id: string; kind: "boost" | "ad"; name: string; objective: string; status: string; startsAt: string; endsAt: string; reviewReason: string | null; metrics: Metrics };

export default function Ads() {
  const { t } = useI18n();
  const [params] = useSearchParams();
  const [tab, setTab] = useState<"campaigns" | "advertiser">("campaigns");
  const [boost, setBoost] = useState<string | null>(params.get("post"));
  const s = useAsync(() => api<{ items: Campaign[] }>("/campaigns"), []);
  return (
    <main className="page page-wide">
      <div className="page-head"><h1 className="h2">{t("ads.title")}</h1><button className="btn btn-primary btn-sm" onClick={() => setBoost("")}><Icon name="megaphone" size={18} /> {t("ads.boost")}</button></div>
      <div className="alert alert-info">{t("ads.reviewNote")}</div>
      {params.get("payment") === "success" && <div className="alert alert-success">{t("wallet.paymentSuccess")}</div>}
      <Tabs value={tab} onChange={setTab} items={[["campaigns", t("ads.campaigns")], ["advertiser", t("ads.advertiser")]]} />
      {tab === "campaigns" ? <Async s={s}>{(d) => d.items.length === 0 ? <Empty icon="megaphone" title={t("ads.empty")} /> : (
        <div className="stack">{d.items.map((c) => <CampaignCard key={c.id} c={c} onChange={s.reload} />)}</div>
      )}</Async> : <Advertiser />}
      {boost !== null && <BoostModal postId={boost} onClose={() => setBoost(null)} onDone={() => { setBoost(null); s.reload(); }} />}
    </main>
  );
}

function CampaignCard({ c, onChange }: { c: Campaign; onChange: () => void }) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const m = c.metrics;
  const money = (v: number) => c.kind === "boost" ? fmtNum(v, locale) : fmtMoney(v, "USD", locale);
  const act = async (a: "pause" | "resume" | "cancel") => {
    if (a === "cancel" && !confirm(t("ads.cancelCampaign") + "؟")) return;
    try { await api(`/campaigns/${c.id}/${a}`, { body: {} }); onChange(); } catch (x) { toast(errorText(x, t)); }
  };
  const pay = async () => {
    try { const r = await api<{ checkoutUrl: string }>(`/campaigns/${c.id}/pay`, { body: { successUrl: siteUrl(`/ads?payment=success`), cancelUrl: siteUrl(`/ads`) } }); location.assign(r.checkoutUrl); }
    catch (x) { toast(errorText(x, t)); }
  };
  return (
    <div className="card stack-1">
      <div className="row between"><div><b>{c.name}</b><div className="xs muted">{t(`ads.objectives.${c.objective}`)} · {fmtDay(c.startsAt, locale)} – {fmtDay(c.endsAt, locale)}</div></div><span className={`badge ${c.status === "active" ? "badge-success" : c.status === "rejected" ? "badge-danger" : ""}`}>{t(`ads.status.${c.status}`)}</span></div>
      {c.status === "rejected" && c.reviewReason && <div className="alert alert-error small">{c.reviewReason}</div>}
      <div className="grid-3" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(110px, 1fr))" }}>
        <div><div className="xs muted">{t("ads.impressions")}</div><b>{fmtNum(m.impressions, locale)}</b></div>
        <div><div className="xs muted">{t("ads.reach")}</div><b>{fmtNum(m.reach, locale)}</b></div>
        <div><div className="xs muted">{t("ads.clicks")}</div><b>{fmtNum(m.clicks, locale)}</b></div>
        <div><div className="xs muted">{t("ads.ctr")}</div><b>{(m.ctr * 100).toFixed(2)}%</b></div>
        <div><div className="xs muted">{c.kind === "boost" ? `${t("ads.spent")} (${t("wallet.coins")})` : t("ads.spent")}</div><b>{money(m.spent)} / {money(m.budget)}</b></div>
      </div>
      <div className="row">
        {c.status === "draft" && c.kind === "ad" && <button className="btn btn-primary btn-sm" onClick={pay}>{t("wallet.buy")}</button>}
        {c.status === "active" && <button className="btn btn-ghost btn-sm" onClick={() => act("pause")}>{t("ads.pause")}</button>}
        {c.status === "paused" && <button className="btn btn-ghost btn-sm" onClick={() => act("resume")}>{t("ads.resume")}</button>}
        {["draft", "pending_review", "active", "paused"].includes(c.status) && <button className="btn btn-ghost btn-sm" onClick={() => act("cancel")}>{t("ads.cancelCampaign")}</button>}
      </div>
    </div>
  );
}

function BoostModal({ postId, onClose, onDone }: { postId: string; onClose: () => void; onDone: () => void }) {
  const { t, locale } = useI18n();
  const { user } = useAuth();
  const posts = useAsync(() => api<{ items: Array<{ id: string; body: string | null; type: string; visibility: string }> }>(`/users/${user!.id}/posts`), [user?.id]);
  const [f, setF] = useState({ postId, objective: "reach", budget: "500", durationDays: "3" });
  const [key] = useState(() => crypto.randomUUID());
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const budget = Number(f.budget), durationDays = Number(f.durationDays);
    if (!f.postId || !Number.isInteger(budget) || budget < 1 || !Number.isInteger(durationDays) || durationDays < 1 || durationDays > 60) return setErr(t("errors.validation_error"));
    setBusy(true); setErr(null);
    try { await api("/campaigns", { body: { kind: "boost", name: `Boost ${new Date().toISOString().slice(0, 10)}`, objective: f.objective, postId: f.postId, budget, durationDays, targeting: {}, idempotencyKey: key } }); onDone(); }
    catch (x) { setErr(errorText(x, t)); setBusy(false); }
  };
  return (
    <Modal title={t("ads.boost")} onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        <Field label={t("ads.post")}>
          <Async s={posts}>{(d) => { const list = d.items.filter((p) => p.visibility === "public"); return list.length === 0 ? <p className="small muted">{t("ads.noPublicPosts")}</p> : (
            <select className="input" value={f.postId} onChange={(e) => setF({ ...f, postId: e.target.value })}><option value="">—</option>{list.map((p) => <option key={p.id} value={p.id}>{(p.body || p.type).slice(0, 60)}</option>)}</select>
          ); }}</Async>
        </Field>
        <Field label={t("ads.objective")}><select className="input" value={f.objective} onChange={(e) => setF({ ...f, objective: e.target.value })}>{["reach", "engagement", "profile_visits", "video_views"].map((o) => <option key={o} value={o}>{t(`ads.objectives.${o}`)}</option>)}</select></Field>
        <div className="grid-2" style={{ gridTemplateColumns: "1fr 1fr" }}>
          <Field label={`${t("ads.budget")} (${t("wallet.coins")})`}><input className="input" type="number" min={1} value={f.budget} onChange={(e) => setF({ ...f, budget: e.target.value })} /></Field>
          <Field label={t("ads.duration")}><input className="input" type="number" min={1} max={60} value={f.durationDays} onChange={(e) => setF({ ...f, durationDays: e.target.value })} /></Field>
        </div>
        <p className="xs faint">{t("ads.boostNote", { n: fmtNum(Number(f.budget) || 0, locale) })}</p>
        {err && <div className="alert alert-error">{err}</div>}
        <button className="btn btn-primary btn-block" disabled={busy}>{busy ? t("common.loading") : t("ads.boost")}</button>
      </form>
    </Modal>
  );
}

function Advertiser() {
  const { t, locale } = useI18n();
  const s = useAsync(() => api<{ advertiser: { businessName: string; status: string } | null; invoices: Array<{ id: string; number: string; amountCents: number; currency: string; createdAt: string }> }>("/advertisers/me"), []);
  const [f, setF] = useState({ businessName: "", website: "", country: "", billingEmail: "" });
  const [err, setErr] = useState<string | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setErr(null);
    try { await api("/advertisers", { body: { ...f, website: f.website || undefined, country: f.country.toUpperCase() } }); s.reload(); } catch (x) { setErr(errorText(x, t)); }
  };
  return <Async s={s}>{(d) => d.advertiser ? (
    <div className="stack">
      <div className="card row between"><b>{d.advertiser.businessName}</b><span className="badge">{d.advertiser.status}</span></div>
      {d.invoices.length === 0 ? <Empty icon="inbox" title={t("common.empty")} /> : d.invoices.map((i) => <div key={i.id} className="card row between small"><span>{i.number}</span><span>{fmtDay(i.createdAt, locale)}</span><b>{fmtMoney(i.amountCents, i.currency, locale)}</b></div>)}
    </div>
  ) : (
    <form className="card stack" onSubmit={submit}>
      <p className="small muted">{t("ads.advertiserIntro")}</p>
      <Field label={t("ads.businessName")}><input className="input" required minLength={2} maxLength={120} value={f.businessName} onChange={(e) => setF({ ...f, businessName: e.target.value })} /></Field>
      <Field label={t("profile.website")} hint={t("common.optional")}><input className="input" dir="ltr" type="url" value={f.website} onChange={(e) => setF({ ...f, website: e.target.value })} /></Field>
      <Field label={t("ads.country")}><input className="input" dir="ltr" required maxLength={2} placeholder="DZ" value={f.country} onChange={(e) => setF({ ...f, country: e.target.value })} /></Field>
      <Field label={t("ads.billingEmail")}><input className="input" dir="ltr" type="email" required value={f.billingEmail} onChange={(e) => setF({ ...f, billingEmail: e.target.value })} /></Field>
      {err && <div className="alert alert-error">{err}</div>}
      <button className="btn btn-primary">{t("common.create")}</button>
    </form>
  )}</Async>;
}
