import { useState } from "react";
import { api } from "../../lib/api";
import { errorText } from "../../lib/errors";
import { useI18n } from "../../lib/i18n";
import { fmtDate, fmtNum } from "../../lib/format";
import { loadPlans, type PlanBenefits } from "../../lib/plans";
import { txt, type I18nText } from "../../lib/verification";
import { Async, Empty, Field, Modal, Tabs, UserLine, useAsync, useToast } from "../../components/ui";
import { PlanBadge } from "../../components/PlanBadge";
import { Head, useReason, type Perm, type UC } from "./shared";

type AdminPlan = {
  key: string; name: I18nText; description: I18nText; color: string; icon: string; priceCoins: number | null; periodDays: number; benefits: PlanBenefits;
  limits: { storyDurationSec?: number; storyStickers?: number }; renewal: "auto" | "manual"; graceDays: number; notifyDaysBefore: number; googleProductId: string | null;
  active: boolean; sortOrder: number; subscribers: number;
};
type PlansRes = { items: AdminPlan[]; caps: { storyDurationSec: number; storyStickers: number } };
type SubRow = { id: string; planKey: string; provider: string; status: string; autoRenew: boolean; startedAt: string; currentPeriodEnd: string; lastChargeCoins: number | null; endedAt: string | null; user: UC };
const ICONS = ["star", "crown", "diamond", "flame", "rocket", "bolt", "heart", "shield"] as const;
const BOOL_BENEFITS = ["badge", "avatarFrame", "animatedAvatar", "advancedAnalytics", "searchBoost", "reachBoost", "videoLinks", "liveExclusive", "prioritySupport", "video4k", "noWatermark"] as const;
const BG_KINDS = ["gradient", "light", "seasonal", "tier", "video", "animated_image"] as const;
type Tab = "stats" | "plans" | "subscribers";

/** إدارة الاشتراكات: نظرة عامة، الباقات (إنشاء وتعديل وتفعيل)، المشتركون (منح وتمديد وسحب مع سبب يُسجَّل) */
export default function SubscriptionsAdmin({ can }: { can: (p: Perm) => boolean }) {
  const { t } = useI18n();
  const [tab, setTab] = useState<Tab>("stats");
  void can;
  return (
    <>
      <Head title={t("admin.subscriptions")} />
      <Tabs value={tab} onChange={setTab} items={[["stats", t("subs.admin.stats")], ["plans", t("subs.admin.plansTab")], ["subscribers", t("subs.admin.subscribers")]]} />
      {tab === "stats" && <Stats />}
      {tab === "plans" && <Plans />}
      {tab === "subscribers" && <Subscribers />}
    </>
  );
}

function Stats() {
  const { t, locale } = useI18n();
  const s = useAsync(() => api<{ stats: Record<string, number> }>("/admin/subscriptions/stats"), []);
  return <Async s={s}>{({ stats }) => (
    <div className="grid-3" data-testid="subs-stats">
      {([["active", "activeN"], ["grace", "graceN"], ["new30", "new30"], ["renewed30", "renewed30"], ["expired30", "expired30"], ["coins30", "coins30"]] as const).map(([k, l]) => (
        <div key={k} className="stat"><div className="l">{t(`subs.admin.${l}`)}</div><div className="v">{fmtNum(stats[k] ?? 0, locale)}</div></div>
      ))}
    </div>
  )}</Async>;
}

function Plans() {
  const { t, locale } = useI18n();
  const toast = useToast();
  const p = useAsync(() => api<PlansRes>("/admin/subscriptions/plans"), []);
  const [edit, setEdit] = useState<AdminPlan | "new" | null>(null);
  const toggle = async (x: AdminPlan) => {
    try { await api(`/admin/subscriptions/plans/${x.key}`, { method: "PATCH", body: { active: !x.active } }); p.reload(); void loadPlans(true); } catch (e) { toast(errorText(e, t)); }
  };
  return (
    <div className="stack">
      <p className="small muted">{t("subs.admin.inactiveNote")}</p>
      <button className="btn btn-primary btn-sm" style={{ alignSelf: "flex-start" }} data-testid="plan-new" onClick={() => setEdit("new")}>{t("subs.admin.newPlan")}</button>
      <Async s={p}>{(d) => (
        <div className="table-wrap"><table className="table" data-testid="admin-plans"><thead><tr><th>{t("subs.admin.plan")}</th><th>{t("subs.admin.price")}</th><th>{t("subs.admin.renewal")}</th><th>{t("subs.admin.subscribers")}</th><th>{t("subs.admin.active")}</th><th /></tr></thead>
          <tbody>{d.items.map((x) => (
            <tr key={x.key} data-plan={x.key}>
              <td><span className="row" style={{ gap: 6 }}><PlanBadge plan={x.key === "free" ? null : x.key} /><b>{txt(x.name, locale)}</b> <code className="xs faint">{x.key}</code></span></td>
              <td>{x.priceCoins == null ? "—" : `${fmtNum(x.priceCoins, locale)} / ${x.periodDays}d`}</td>
              <td className="small">{x.renewal === "auto" ? t("subs.autoR") : t("subs.manual")}</td>
              <td>{fmtNum(x.subscribers, locale)}</td>
              <td><input type="checkbox" className="switch" checked={x.active} onChange={() => toggle(x)} aria-label={t("subs.admin.active")} data-testid="plan-active" /></td>
              <td><button className="btn btn-ghost btn-sm" data-testid="plan-edit" onClick={() => setEdit(x)}>{t("subs.admin.editPlan")}</button></td>
            </tr>
          ))}</tbody></table></div>
      )}</Async>
      {edit && p.data && <PlanForm init={edit === "new" ? null : edit} caps={p.data.caps} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); p.reload(); void loadPlans(true); }} />}
    </div>
  );
}

function PlanForm({ init, caps, onClose, onSaved }: { init: AdminPlan | null; caps: PlansRes["caps"]; onClose: () => void; onSaved: () => void }) {
  const { t } = useI18n();
  const [f, setF] = useState(() => ({
    key: init?.key ?? "", name: { ar: init?.name.ar ?? "", en: init?.name.en ?? "", fr: init?.name.fr ?? "" }, description: { ar: init?.description.ar ?? "", en: init?.description.en ?? "", fr: init?.description.fr ?? "" },
    color: init?.color ?? "#A855F7", icon: init?.icon ?? "star", priceCoins: init?.priceCoins == null ? "" : String(init.priceCoins), periodDays: String(init?.periodDays ?? 30),
    renewal: init?.renewal ?? "auto", graceDays: String(init?.graceDays ?? 3), notifyDaysBefore: String(init?.notifyDaysBefore ?? 3), sortOrder: String(init?.sortOrder ?? 0),
    active: init?.active ?? false, benefits: { ...(init?.benefits ?? {}) } as PlanBenefits,
    custom: (init?.benefits.custom ?? []).map((c) => c.ar || c.en || c.fr || "").join("\n"),
    storyDurationSec: String(init?.limits.storyDurationSec ?? 15), storyStickers: String(init?.limits.storyStickers ?? 10), googleProductId: init?.googleProductId ?? "",
  }));
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((o) => ({ ...o, [k]: v }));
  const isFree = init?.key === "free";
  const save = async () => {
    setBusy(true); setErr(null);
    const { custom: _c, ...benefits } = f.benefits;
    const custom = f.custom.split("\n").map((s) => s.trim()).filter(Boolean).slice(0, 10).map((s) => ({ ar: s, en: s, fr: s }));
    const body = {
      name: f.name, description: f.description, color: f.color, icon: f.icon, priceCoins: isFree || f.priceCoins.trim() === "" ? null : Number(f.priceCoins),
      periodDays: Number(f.periodDays), renewal: f.renewal, graceDays: Number(f.graceDays), notifyDaysBefore: Number(f.notifyDaysBefore), sortOrder: Number(f.sortOrder), active: f.active,
      benefits: { ...benefits, custom }, limits: { storyDurationSec: Number(f.storyDurationSec), storyStickers: Number(f.storyStickers) }, googleProductId: f.googleProductId.trim() || null,
    };
    try {
      if (init) await api(`/admin/subscriptions/plans/${init.key}`, { method: "PATCH", body });
      else await api("/admin/subscriptions/plans", { body: { ...body, key: f.key.trim() } });
      onSaved();
    } catch (e) { setErr(errorText(e, t)); setBusy(false); }
  };
  const kinds = f.benefits.backgroundKinds ?? [];
  return (
    <Modal title={init ? t("subs.admin.editPlan") : t("subs.admin.newPlan")} onClose={onClose}>
      <form className="stack" data-testid="plan-form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        {!init && <Field label={t("subs.admin.key")}><input className="input" dir="ltr" value={f.key} onChange={(e) => set("key", e.target.value.toLowerCase())} pattern="[a-z][a-z0-9_]{1,31}" required /></Field>}
        <div className="grid-3">
          {(["ar", "en", "fr"] as const).map((l) => <Field key={l} label={t(`subs.admin.name${l[0].toUpperCase()}${l[1]}`)}><input className="input" dir={l === "ar" ? "rtl" : "ltr"} maxLength={60} value={f.name[l]} onChange={(e) => set("name", { ...f.name, [l]: e.target.value })} /></Field>)}
        </div>
        <div className="grid-3">
          {(["ar", "en", "fr"] as const).map((l) => <Field key={l} label={t(`subs.admin.desc${l[0].toUpperCase()}${l[1]}`)}><textarea className="textarea" dir={l === "ar" ? "rtl" : "ltr"} maxLength={400} value={f.description[l]} onChange={(e) => set("description", { ...f.description, [l]: e.target.value })} /></Field>)}
        </div>
        <div className="grid-3">
          <Field label={t("subs.admin.price")}><input className="input" type="number" min={1} disabled={isFree} value={f.priceCoins} onChange={(e) => set("priceCoins", e.target.value)} data-testid="plan-price" /></Field>
          <Field label={t("subs.admin.period")}><input className="input" type="number" min={1} max={366} value={f.periodDays} onChange={(e) => set("periodDays", e.target.value)} /></Field>
          <Field label={t("subs.admin.renewal")}><select className="input" value={f.renewal} onChange={(e) => set("renewal", e.target.value as "auto" | "manual")}><option value="auto">{t("subs.autoR")}</option><option value="manual">{t("subs.manual")}</option></select></Field>
          <Field label={t("subs.admin.graceDays")}><input className="input" type="number" min={0} max={30} value={f.graceDays} onChange={(e) => set("graceDays", e.target.value)} /></Field>
          <Field label={t("subs.admin.notifyDays")}><input className="input" type="number" min={0} max={30} value={f.notifyDaysBefore} onChange={(e) => set("notifyDaysBefore", e.target.value)} /></Field>
          <Field label={t("subs.admin.sort")}><input className="input" type="number" min={0} max={1000} value={f.sortOrder} onChange={(e) => set("sortOrder", e.target.value)} /></Field>
          <Field label={t("subs.admin.color")}><input className="input" type="color" value={f.color} onChange={(e) => set("color", e.target.value)} /></Field>
          <Field label={t("subs.admin.icon")}><select className="input" value={f.icon} onChange={(e) => set("icon", e.target.value)}>{ICONS.map((i) => <option key={i} value={i}>{i}</option>)}</select></Field>
          <label className="row" style={{ gap: 8, alignSelf: "end" }}><input type="checkbox" className="switch" checked={f.active} onChange={(e) => set("active", e.target.checked)} /> {t("subs.admin.active")}</label>
        </div>
        <b>{t("subs.admin.benefits")}</b>
        <div className="grid-3">
          {BOOL_BENEFITS.map((b) => <label key={b} className="row" style={{ gap: 8 }}><input type="checkbox" checked={!!(f.benefits as Record<string, unknown>)[b]} onChange={(e) => set("benefits", { ...f.benefits, [b]: e.target.checked })} /> <span className="small">{t(`subs.benefits.${b}`)}</span></label>)}
        </div>
        <div className="row" style={{ gap: 8, flexWrap: "wrap" }}><span className="small">{t("subs.benefits.backgrounds")}:</span>
          {BG_KINDS.map((k) => <label key={k} className="row xs" style={{ gap: 4 }}><input type="checkbox" checked={kinds.includes(k)} onChange={(e) => set("benefits", { ...f.benefits, backgroundKinds: e.target.checked ? [...kinds, k] : kinds.filter((x) => x !== k) })} /> {t(`decor.kinds.${k}`)}</label>)}
        </div>
        <Field label={t("subs.admin.custom")}><textarea className="textarea" value={f.custom} onChange={(e) => set("custom", e.target.value)} /></Field>
        <b>{t("subs.admin.limits")}</b>
        <div className="grid-3">
          <Field label={`${t("subs.admin.storyDuration")} (≤ ${caps.storyDurationSec})`}><input className="input" type="number" min={3} max={caps.storyDurationSec} value={f.storyDurationSec} onChange={(e) => set("storyDurationSec", e.target.value)} /></Field>
          <Field label={`${t("subs.admin.storyStickers")} (≤ ${caps.storyStickers})`}><input className="input" type="number" min={0} max={caps.storyStickers} value={f.storyStickers} onChange={(e) => set("storyStickers", e.target.value)} /></Field>
          <Field label={t("subs.admin.googleProduct")}><input className="input" dir="ltr" maxLength={100} value={f.googleProductId} onChange={(e) => set("googleProductId", e.target.value)} /></Field>
        </div>
        {err && <div className="alert alert-error" role="alert">{err}</div>}
        <button className="btn btn-primary btn-block" disabled={busy} data-testid="plan-save">{t("common.save")}</button>
      </form>
    </Modal>
  );
}

function Subscribers() {
  const { t, locale } = useI18n();
  const toast = useToast();
  const { ask, el } = useReason();
  const [status, setStatus] = useState<"" | "active" | "grace" | "expired" | "canceled">("active");
  const list = useAsync(() => api<{ items: SubRow[] }>("/admin/subscriptions", status ? { query: { status } } : {}), [status]);
  const plans = useAsync(() => api<PlansRes>("/admin/subscriptions/plans"), []);
  const [grant, setGrant] = useState<{ userId: string; planKey: string; days: string }>({ userId: "", planKey: "", days: "30" });
  const doGrant = async () => {
    const reason = await ask(t("subs.admin.grant")); if (!reason) return;
    try { await api("/admin/subscriptions/grant", { body: { userId: grant.userId.trim(), planKey: grant.planKey, days: Number(grant.days), reason } }); toast(t("common.saved")); list.reload(); }
    catch (e) { toast(errorText(e, t)); }
  };
  const revoke = async (userId: string) => {
    const reason = await ask(t("subs.admin.revoke")); if (!reason) return;
    try { await api("/admin/subscriptions/revoke", { body: { userId, reason } }); toast(t("common.saved")); list.reload(); } catch (e) { toast(errorText(e, t)); }
  };
  return (
    <div className="stack">
      {el}
      <form className="card row" style={{ gap: 8, flexWrap: "wrap", alignItems: "flex-end" }} data-testid="grant-form" onSubmit={(e) => { e.preventDefault(); void doGrant(); }}>
        <Field label={t("subs.admin.userId")}><input className="input" dir="ltr" value={grant.userId} onChange={(e) => setGrant({ ...grant, userId: e.target.value })} required pattern="[0-9a-fA-F-]{36}" /></Field>
        <Field label={t("subs.admin.plan")}><select className="input" value={grant.planKey} onChange={(e) => setGrant({ ...grant, planKey: e.target.value })} required>
          <option value="" />{(plans.data?.items ?? []).filter((p) => p.key !== "free").map((p) => <option key={p.key} value={p.key}>{txt(p.name, locale)}</option>)}</select></Field>
        <Field label={t("subs.admin.days")}><input className="input" type="number" min={1} max={366} value={grant.days} onChange={(e) => setGrant({ ...grant, days: e.target.value })} /></Field>
        <button className="btn btn-primary btn-sm">{t("subs.admin.grant")}</button>
      </form>
      <Tabs value={status} onChange={setStatus} items={[["active", t("subs.status.active")], ["grace", t("subs.status.grace")], ["expired", t("subs.status.expired")], ["canceled", t("subs.status.canceled")], ["", t("ledger.all")]]} />
      <Async s={list}>{(d) => d.items.length === 0 ? <Empty icon="users" title={t("common.empty")} /> : (
        <div className="table-wrap"><table className="table" data-testid="admin-subs"><thead><tr><th>{t("subs.admin.user")}</th><th>{t("subs.admin.plan")}</th><th>{t("common.status")}</th><th>{t("subs.admin.provider")}</th><th>{t("subs.admin.ends")}</th><th /></tr></thead>
          <tbody>{d.items.map((x) => (
            <tr key={x.id}>
              <td><UserLine u={x.user} size={28} /></td>
              <td><span className="row" style={{ gap: 4 }}><PlanBadge plan={x.planKey} /> {x.planKey}</span></td>
              <td><span className="badge">{t(`subs.status.${x.status}`)}</span>{x.autoRenew && <span className="xs faint"> · {t("subs.autoR")}</span>}</td>
              <td className="small">{x.provider}{x.lastChargeCoins ? ` · ${fmtNum(x.lastChargeCoins, locale)}` : ""}</td>
              <td className="small">{fmtDate(x.endedAt ?? x.currentPeriodEnd, locale)}</td>
              <td>{(x.status === "active" || x.status === "grace") && <button className="btn btn-ghost btn-sm" onClick={() => revoke(x.user.id)}>{t("subs.admin.revoke")}</button>}</td>
            </tr>
          ))}</tbody></table></div>
      )}</Async>
    </div>
  );
}
