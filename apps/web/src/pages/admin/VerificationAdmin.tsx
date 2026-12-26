/** إدارة التوثيق المتعدد: أنواع التوثيق ومزاياها، وتوثيق حساب مباشرة وسجله. الخادم يتحقق من الصلاحيات ويسجل كل خطوة. */
import { useEffect, useState } from "react";
import { api } from "../../lib/api";
import { errorText } from "../../lib/errors";
import { useI18n } from "../../lib/i18n";
import { fmtDate, fmtMoney } from "../../lib/format";
import { Async, Empty, Field, Modal, Verified, useAsync, useToast } from "../../components/ui";
import { loadVerificationTypes, txt, type I18nText } from "../../lib/verification";
import { Head, useReason, type Perm } from "./shared";

type AdminType = {
  key: string; name: I18nText; description: I18nText; requirements: I18nText; color: string; icon: string;
  benefits: { avatarFrame?: boolean; animatedAvatar?: boolean; backgroundKinds?: string[]; searchBoost?: boolean; reachBoost?: boolean; videoLinks?: boolean; liveExclusive?: boolean; prioritySupport?: boolean };
  defaultMonths: number | null; priceCoins?: number | null; priceCents?: number | null; trialDays?: number; requestable: boolean; active: boolean; sortOrder: number; users: number;
};
type TypesRes = { items: AdminType[]; icons: string[]; backgroundKinds: string[] };
const LOCALES = ["ar", "en", "fr"] as const;

export function VerificationTypesAdmin({ can }: { can: (p: Perm) => boolean }) {
  // لوحة الإدارة تعرض أحدث الألوان والرموز دائماً (لا نسخة المتصفح المؤقتة)
  useEffect(() => { void loadVerificationTypes(true); }, []);
  const { t, locale } = useI18n();
  const s = useAsync(() => api<TypesRes>("/admin/verification-types"), []);
  const [edit, setEdit] = useState<AdminType | "new" | null>(null);
  const editable = can("verification.types");
  return (
    <>
      <Head title={t("verif.types")}>{editable && <button className="btn btn-primary btn-sm" data-testid="vtype-new" onClick={() => setEdit("new")}>{t("verif.newType")}</button>}</Head>
      <div className="alert alert-info small">{t("verif.policy")}</div>
      <Async s={s}>{(d) => d.items.length === 0 ? <Empty icon="verified" title={t("common.empty")} /> : (
        <div className="stack-1">{d.items.map((x) => (
          <div key={x.key} className="card row between" data-testid="vtype-row" data-key={x.key} style={{ opacity: x.active ? 1 : 0.55 }}>
            <div className="row" style={{ gap: 12 }}>
              <Verified type={x.key} size={30} />
              <div className="stack" style={{ gap: 2 }}>
                <b>{txt(x.name, locale)} <span className="xs faint" dir="ltr">{x.key}</span></b>
                <span className="xs muted">{txt(x.description, locale)}</span>
                <span className="row wrap xs" style={{ gap: 4 }}>
                  {x.benefits.avatarFrame && <span className="badge">{t("verif.b.avatarFrame")}</span>}
                  {x.benefits.animatedAvatar && <span className="badge">{t("verif.b.animatedAvatar")}</span>}
                  {(x.benefits.backgroundKinds ?? []).map((k) => <span key={k} className="badge">{t(`decor.kinds.${k}`)}</span>)}
                  {(["searchBoost", "reachBoost", "videoLinks", "liveExclusive", "prioritySupport"] as const).filter((b) => x.benefits[b]).map((b) => <span key={b} className="badge">{t(`verif.b.${b}`)}</span>)}
                  {!!x.priceCents && <span className="badge badge-gold" data-testid={`vtype-usd-${x.key}`}>{t("plan.perMonth", { p: fmtMoney(x.priceCents, "USD", locale) })}{!!x.trialDays && ` · ${t("plan.trial", { n: x.trialDays })}`}</span>}
                  {!!x.priceCoins && <span className="badge badge-gold" data-testid={`vtype-price-${x.key}`}>{t("verif.buy.perMonth", { n: x.priceCoins })}</span>}
                  {!x.requestable && <span className="badge badge-purple">{t("verif.adminOnly")}</span>}
                  {!x.active && <span className="badge badge-danger">{t("verif.inactive")}</span>}
                </span>
              </div>
            </div>
            <div className="row" style={{ gap: 8 }}>
              <span className="xs faint">{t("verif.holders", { n: x.users })}</span>
              {editable && <button className="btn btn-ghost btn-sm" data-testid="vtype-edit" onClick={() => setEdit(x)}>{t("common.edit")}</button>}
            </div>
          </div>
        ))}</div>
      )}</Async>
      {edit && s.data && <TypeForm init={edit === "new" ? null : edit} meta={s.data} onClose={(saved) => { setEdit(null); if (saved) { s.reload(); void loadVerificationTypes(true); } }} />}
    </>
  );
}

function TypeForm({ init, meta, onClose }: { init: AdminType | null; meta: TypesRes; onClose: (saved: boolean) => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [f, setF] = useState(() => ({
    key: init?.key ?? "", name: { ar: "", en: "", fr: "", ...init?.name }, description: { ar: "", en: "", fr: "", ...init?.description }, requirements: { ar: "", en: "", fr: "", ...init?.requirements },
    color: init?.color ?? "#3B82F6", icon: init?.icon ?? "check", benefits: { avatarFrame: false, animatedAvatar: false, searchBoost: false, reachBoost: false, videoLinks: false, liveExclusive: false, prioritySupport: false, backgroundKinds: [] as string[], ...init?.benefits },
    priceCoins: init?.priceCoins ?? null as number | null, usd: init?.priceCents ? String(init.priceCents / 100) : "", trialDays: init?.trialDays ?? 0,
    defaultMonths: init?.defaultMonths ?? null as number | null, requestable: init?.requestable ?? true, active: init?.active ?? true, sortOrder: init?.sortOrder ?? 100,
  }));
  const [busy, setBusy] = useState(false);
  const loc = (field: "name" | "description" | "requirements", l: (typeof LOCALES)[number], v: string) => setF({ ...f, [field]: { ...f[field], [l]: v } });
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true);
    const clean = (o: I18nText) => Object.fromEntries(Object.entries(o).filter(([, v]) => v && v.trim()));
    const body = { name: clean(f.name), description: clean(f.description), requirements: clean(f.requirements), color: f.color, icon: f.icon, benefits: f.benefits, defaultMonths: f.defaultMonths, priceCoins: f.priceCoins, priceCents: f.usd ? Math.round(Number(f.usd) * 100) : null, trialDays: f.trialDays, requestable: f.requestable, active: f.active, sortOrder: f.sortOrder };
    try {
      if (init) await api(`/admin/verification-types/${init.key}`, { method: "PATCH", body });
      else await api("/admin/verification-types", { body: { ...body, key: f.key.trim() } });
      toast(t("common.saved")); onClose(true);
    } catch (x) { toast(errorText(x, t)); } finally { setBusy(false); }
  };
  const kinds = f.benefits.backgroundKinds ?? [];
  return (
    <Modal title={init ? t("verif.editType") : t("verif.newType")} onClose={() => onClose(false)}>
      <form className="stack" onSubmit={save} data-testid="vtype-form">
        {!init && <Field label={t("verif.key")} hint={t("verif.keyHint")}><input className="input" dir="ltr" required pattern="[a-z][a-z0-9_]{1,31}" value={f.key} onChange={(e) => setF({ ...f, key: e.target.value })} data-testid="vtype-key" /></Field>}
        {(["name", "description", "requirements"] as const).map((field) => (
          <Field key={field} label={t(`verif.f.${field}`)}>
            <div className="stack-1">{LOCALES.map((l) => <input key={l} className="input" dir={l === "ar" ? "rtl" : "ltr"} placeholder={l.toUpperCase()} maxLength={field === "name" ? 60 : 400} value={f[field][l] ?? ""} onChange={(e) => loc(field, l, e.target.value)} data-testid={`vtype-${field}-${l}`} />)}</div>
          </Field>
        ))}
        <div className="row" style={{ gap: 12, flexWrap: "wrap" }}>
          <Field label={t("verif.f.color")}><input type="color" value={f.color} onChange={(e) => setF({ ...f, color: e.target.value })} data-testid="vtype-color" /></Field>
          <Field label={t("verif.f.icon")}><select className="input" value={f.icon} onChange={(e) => setF({ ...f, icon: e.target.value })} data-testid="vtype-icon">{meta.icons.map((i) => <option key={i} value={i}>{t(`verif.icon.${i}`)}</option>)}</select></Field>
          <Field label={t("verif.f.defaultMonths")} hint={t("verif.emptyPermanent")}><input className="input" type="number" min={1} max={60} value={f.defaultMonths ?? ""} onChange={(e) => setF({ ...f, defaultMonths: e.target.value ? Number(e.target.value) : null })} /></Field>
          <Field label={t("verif.f.priceCents")} hint={t("verif.priceCentsHint")}><input className="input" dir="ltr" type="number" min={0.99} max={1000} step={0.01} data-testid="vtype-usd" value={f.usd} onChange={(e) => setF({ ...f, usd: e.target.value })} /></Field>
          <Field label={t("verif.f.trialDays")}><input className="input" type="number" min={0} max={30} data-testid="vtype-trial" value={f.trialDays} onChange={(e) => setF({ ...f, trialDays: Number(e.target.value) || 0 })} /></Field>
          <Field label={t("verif.f.priceCoins")} hint={t("verif.priceHint")}><input className="input" type="number" min={1} max={1000000} data-testid="vtype-price" value={f.priceCoins ?? ""} onChange={(e) => setF({ ...f, priceCoins: e.target.value ? Number(e.target.value) : null })} /></Field>
        </div>
        <b className="small">{t("verif.f.benefits")}</b>
        {(["avatarFrame", "animatedAvatar", "searchBoost", "reachBoost", "videoLinks", "liveExclusive", "prioritySupport"] as const).map((b) => <label key={b} className="row between small"><span>{t(`verif.b.${b}`)}</span><input type="checkbox" className="switch" checked={!!f.benefits[b]} onChange={(e) => setF({ ...f, benefits: { ...f.benefits, [b]: e.target.checked } })} data-testid={`vtype-b-${b}`} /></label>)}
        <div className="small">{t("verif.b.backgroundKinds")}</div>
        <div className="row wrap" style={{ gap: 8 }}>{meta.backgroundKinds.map((k) => <label key={k} className="row xs" style={{ gap: 4 }}><input type="checkbox" checked={kinds.includes(k)} onChange={(e) => setF({ ...f, benefits: { ...f.benefits, backgroundKinds: e.target.checked ? [...kinds, k] : kinds.filter((x) => x !== k) } })} data-testid={`vtype-bg-${k}`} />{t(`decor.kinds.${k}`)}</label>)}</div>
        <label className="row between small"><span>{t("verif.f.requestable")}</span><input type="checkbox" className="switch" checked={f.requestable} onChange={(e) => setF({ ...f, requestable: e.target.checked })} /></label>
        <label className="row between small"><span>{t("verif.f.active")}</span><input type="checkbox" className="switch" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} data-testid="vtype-active" /></label>
        <Field label={t("verif.f.sortOrder")}><input className="input" type="number" min={0} max={10000} value={f.sortOrder} onChange={(e) => setF({ ...f, sortOrder: Number(e.target.value) || 0 })} /></Field>
        <button className="btn btn-primary" disabled={busy} data-testid="vtype-save">{busy ? t("common.loading") : t("common.save")}</button>
      </form>
    </Modal>
  );
}

type LogRow = { id: string; action: string; typeKey: string | null; prevTypeKey: string | null; source: string; reason: string | null; expiresAt: string | null; actor: string | null; createdAt: string };
/** لوحة التوثيق داخل الملف الإداري للحساب: الحالة الحالية، منح أو تغيير أو تمديد بسبب داخلي، سحب، والسجل */
export function UserVerificationPanel({ userId, can }: { userId: string; can: (p: Perm) => boolean }) {
  // لوحة الإدارة تعرض أحدث الألوان والرموز دائماً (لا نسخة المتصفح المؤقتة)
  useEffect(() => { void loadVerificationTypes(true); }, []);
  const { t, locale } = useI18n();
  const toast = useToast();
  const { ask, el } = useReason();
  const s = useAsync(() => api<{ current: { type: string | null; since: string | null; until: string | null }; log: LogRow[] }>(`/admin/users/${userId}/verification`), [userId]);
  const types = useAsync(() => api<TypesRes>("/admin/verification-types"), []);
  const [type, setType] = useState("");
  const [months, setMonths] = useState("");
  const grant = async () => {
    const tk = type || s.data?.current.type || types.data?.items.find((x) => x.active)?.key;
    if (!tk) return;
    const reason = await ask(t("verif.grantReason")); if (!reason) return;
    try { await api(`/admin/users/${userId}/verification`, { method: "PUT", body: { type: tk, months: months ? Number(months) : null, reason } }); toast(t("common.saved")); s.reload(); } catch (x) { toast(errorText(x, t)); }
  };
  const revoke = async () => {
    const reason = await ask(t("verif.revokeReason")); if (!reason) return;
    try { await api(`/admin/users/${userId}/verification`, { method: "DELETE", body: { reason } }); toast(t("common.saved")); s.reload(); } catch (x) { toast(errorText(x, t)); }
  };
  const name = (k: string | null) => (k ? txt(types.data?.items.find((x) => x.key === k)?.name, locale) || k : "—");
  return (
    <div className="card stack-1" data-testid="user-verification">
      <b className="small">{t("admin.verification")}</b>
      <Async s={s}>{(d) => <>
        <div className="row small" style={{ gap: 8 }} data-testid="user-verification-current" data-type={d.current.type ?? ""}>
          {d.current.type ? <><Verified type={d.current.type} size={22} /><span>{name(d.current.type)}</span><span className="xs faint">{d.current.since && fmtDate(d.current.since, locale)} · {d.current.until ? t("verif.until", { date: fmtDate(d.current.until, locale) }) : t("verif.permanent")}</span></> : <span className="muted">{t("verif.none")}</span>}
        </div>
        {can("verification.decide") && <div className="row wrap" style={{ gap: 8 }}>
          <select className="input" style={{ maxWidth: 200 }} value={type || d.current.type || ""} onChange={(e) => setType(e.target.value)} data-testid="user-verification-type">
            {(types.data?.items ?? []).filter((x) => x.active).map((x) => <option key={x.key} value={x.key}>{txt(x.name, locale)}</option>)}
          </select>
          <input className="input" style={{ maxWidth: 140 }} type="number" min={1} max={60} placeholder={t("verif.monthsPh")} value={months} onChange={(e) => setMonths(e.target.value)} data-testid="user-verification-months" />
          <button className="btn btn-primary btn-sm" onClick={grant} data-testid="user-verification-grant">{d.current.type ? t("verif.changeOrExtend") : t("verif.grant")}</button>
          {d.current.type && <button className="btn btn-danger btn-sm" onClick={revoke} data-testid="user-verification-revoke">{t("verif.revoke")}</button>}
        </div>}
        {d.log.length > 0 && <div className="stack-1" data-testid="user-verification-log">
          <div className="xs faint">{t("verif.log")}</div>
          {d.log.map((l) => <div key={l.id} className="xs row wrap" style={{ gap: 6 }} data-action={l.action}>
            <span className="badge">{t(`verif.action.${l.action}`)}</span>
            <span>{l.prevTypeKey && l.action === "change" ? `${name(l.prevTypeKey)} → ` : ""}{name(l.typeKey ?? l.prevTypeKey)}</span>
            {l.expiresAt && <span className="faint">→ {fmtDate(l.expiresAt, locale)}</span>}
            <span className="faint">{t(`verif.source.${l.source}`)}{l.actor && <> · <bdi dir="ltr">@{l.actor}</bdi></>} · <bdi>{fmtDate(l.createdAt, locale)}</bdi></span>
            {l.reason && <span className="muted" dir="auto" style={{ flexBasis: "100%" }}>{l.reason}</span>}
          </div>)}
        </div>}
      </>}</Async>
      {el}
    </div>
  );
}
