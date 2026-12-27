import { useState } from "react";
import { can, endpoints as E, type Coupon } from "@whsto/store-api";
import { COUPON, COUPON_DAYS, couponFacts, couponInput, couponTone, couponWorth } from "@whsto/store-shared";
import { store } from "../../lib/api";
import { useT } from "../../lib/i18n";
import { useAction, useLoad } from "../../lib/util";
import { Dialog, ErrorNote, Icon, Input, Load, onSubmit, Select, Submit, useToast } from "../../ui";
import type { Panel } from "./Manage";

export default function Coupons({ s, locked }: Panel) {
  const { t } = useT(), params = { storeId: s.id }, l = useLoad(`cp${s.id}`, () => store.call(E.coupons, { params })), [open, setOpen] = useState(false), write = !locked && can(s.role, "store.update");
  return <><div className="bar"><p>{t("coupon.lead")}</p>{write && <button className="btn main" onClick={() => setOpen(true)}><Icon name="plus" />{t("coupon.new")}</button>}</div>
    <Load of={l}>{(d) => d.items.length ? <ul className="lines">{d.items.map((c) => <Line key={c.id} c={c} storeId={s.id} write={write} done={l.reload} />)}</ul> : <div className="empty"><p>{t("coupon.none")}</p></div>}</Load>
    {open && <Form s={s} close={() => setOpen(false)} done={l.reload} />}</>;
}
function Line({ c, storeId, write, done }: { c: Coupon; storeId: string; write: boolean; done(): Promise<void> }) {
  const { t, lang } = useT(), tone = couponTone(c), flip = useAction(async () => { await store.call(E.setCoupon, { params: { storeId, couponId: c.id }, body: { active: !c.active } }); await done(); });
  return <li><div><b><bdi dir="ltr">{c.code}</bdi></b> <span className={tone === "on" ? "tag active" : "tag"}>{t(`coupon.${tone}`)}</span><p>{couponWorth(t, c, lang)}</p><p className="dim">{couponFacts(t, c, lang)}</p><ErrorNote error={flip.error} /></div>
    {write && tone !== "over" && <div className="acts"><button className="btn" disabled={flip.busy} onClick={() => void flip.run()}>{t(c.active ? "coupon.stop" : "coupon.start")}</button></div>}</li>;
}
function Form({ s, close, done }: { s: Panel["s"]; close(): void; done(): Promise<void> }) {
  const { t } = useT(), toast = useToast(), [f, set] = useState(COUPON), up = (x: Partial<typeof f>) => set((p) => ({ ...p, ...x })), cur = { currency: s.currency };
  const go = useAction(async () => { await store.call(E.createCoupon, { params: { storeId: s.id }, body: couponInput(f, s.currency) }); toast(t("c.saved")); await done(); close(); });
  return <Dialog title={t("coupon.new")} onClose={close}><form className="form" onSubmit={onSubmit(go.run)}>
    <Input label={t("coupon.code")} hint={t("coupon.code_hint")} dir="ltr" autoCapitalize="characters" autoComplete="off" maxLength={40} value={f.code} onText={(code) => up({ code: code.toUpperCase() })} />
    <fieldset className="choices"><legend>{t("coupon.kind")}</legend>{(["percent", "amount"] as const).map((k) => <label key={k}><input type="radio" name="kind" checked={f.kind === k} onChange={() => up({ kind: k, value: "" })} /><span>{t(`coupon.${k}`)}</span></label>)}</fieldset>
    <div className="two"><Input label={t(`coupon.${f.kind}_v`, cur)} inputMode="decimal" dir="ltr" value={f.value} onText={(value) => up({ value })} /><Input label={t("coupon.min", cur)} optional inputMode="decimal" dir="ltr" value={f.min} onText={(min) => up({ min })} /></div>
    <div className="two"><Input label={t("coupon.max")} hint={t("coupon.max_hint")} optional inputMode="numeric" dir="ltr" value={f.max} onText={(max) => up({ max })} /><Select label={t("coupon.ends")} value={f.days} onText={(days) => up({ days })}><option value="">{t("coupon.ends_never")}</option>{COUPON_DAYS.map((d) => <option key={d} value={d}>{t(`coupon.days_${d}`)}</option>)}</Select></div>
    <p className="dim">{t("coupon.fixed")}</p><ErrorNote error={go.error} /><Submit busy={go.busy}>{t("coupon.create")}</Submit></form></Dialog>;
}
