import { useState } from "react";
import { can, endpoints as E, formatMoney, currencyExponent, parseMoney, type ShippingRate } from "@whsto/store-api";
import { store } from "../../lib/api";
import { useT } from "../../lib/i18n";
import { countries, countryName, join, useAction, useLoad } from "../../lib/util";
import { days } from "../../OrderParts";
import { Check, Dialog, ErrorNote, Icon, Input, Load, onSubmit, Select, Submit, useToast } from "../../ui";
import type { Panel } from "./Manage";

export default function Shipping({ s, locked, lang }: Panel) {
  const { t } = useT(), params = { storeId: s.id }, l = useLoad(`ship${s.id}`, () => store.call(E.shippingRates, { params })), [edit, setEdit] = useState<ShippingRate | "new">(), write = !locked && can(s.role, "store.update");
  return <><div className="bar"><p>{t("ship.lead")}</p>{write && <button className="btn main" onClick={() => setEdit("new")}><Icon name="plus" />{t("ship.add")}</button>}</div>
    <Load of={l}>{(d) => d.items.length ? <ul className="lines">{d.items.map((r) => <Line key={r.id} r={r} storeId={s.id} write={write} edit={() => setEdit(r)} done={l.reload} />)}</ul> : <div className="empty"><p>{t("ship.empty")}</p></div>}</Load>
    {edit && <Form s={s} lang={lang} r={edit === "new" ? undefined : edit} close={() => setEdit(undefined)} done={l.reload} />}</>;
}
function Line({ r, storeId, write, edit, done }: { r: ShippingRate; storeId: string; write: boolean; edit(): void; done(): Promise<void> }) {
  const { t, lang } = useT(), toast = useToast(), del = useAction(async () => { if (!confirm(t("ship.delete_ask", { name: r.name }))) return; await store.call(E.deleteRate, { params: { storeId, rateId: r.id } }); toast(t("ship.deleted")); await done(); });
  return <li><div><b>{r.name}</b>{!r.active && <span className="tag">{t("ship.off")}</span>}<p>{r.countries.length ? join(r.countries.map((c) => countryName(c, lang)), lang) : t("ship.everywhere")}</p>
    <p className="dim">{join([r.price.amount ? formatMoney(r.price, lang) : t("cart.free"), r.freeOver && t("ship.free_from", { price: formatMoney(r.freeOver, lang) }), days(t, r)], lang)}</p><ErrorNote error={del.error} /></div>
    {write && <div className="acts"><button className="btn" onClick={edit}>{t("c.edit")}</button><button className="btn risk" disabled={del.busy} onClick={() => void del.run()}>{t("c.delete")}</button></div>}</li>;
}
const plain = (m: { amount: number; currency: string } | null) => { if (!m) return ""; const e = currencyExponent(m.currency), s = String(m.amount).padStart(e + 1, "0"); return e ? `${s.slice(0, -e)}.${s.slice(-e)}`.replace(/\.?0+$/, "") : s; };
function Form({ s, lang, r, close, done }: { s: Panel["s"]; lang: string; r?: ShippingRate; close(): void; done(): Promise<void> }) {
  const { t } = useT(), toast = useToast(), [f, set] = useState({ name: r?.name ?? "", price: r ? plain(r.price) || "0" : "", freeOver: plain(r?.freeOver ?? null), min: r?.minDays?.toString() ?? "", max: r?.maxDays?.toString() ?? "", active: r?.active ?? true });
  const [list, setList] = useState<string[]>(r ? r.countries : [s.country]), up = (x: Partial<typeof f>) => set((p) => ({ ...p, ...x })), params = { storeId: s.id };
  const go = useAction(async () => {
    const price = parseMoney(f.price, s.currency), freeOver = f.freeOver.trim() ? parseMoney(f.freeOver, s.currency) : null;
    if (price === null || (f.freeOver.trim() && !freeOver)) throw "price_invalid";
    if (!f.min !== !f.max || Number(f.min) > Number(f.max)) throw "days_invalid";
    const body = { name: f.name, countries: list, price, freeOver, minDays: f.min ? Number(f.min) : null, maxDays: f.max ? Number(f.max) : null, active: f.active };
    if (r) await store.call(E.updateRate, { params: { ...params, rateId: r.id }, body }); else await store.call(E.createRate, { params, body });
    toast(t("c.saved")); await done(); close();
  });
  return <Dialog title={t(r ? "ship.edit" : "ship.add")} onClose={close}><form className="form" onSubmit={onSubmit(go.run)}>
    <Input label={t("ship.name")} hint={t("ship.name_hint")} maxLength={80} value={f.name} onText={(name) => up({ name })} />
    <Select label={t("ship.where")} hint={t("ship.where_hint")} optional value="" onText={(c) => c && setList([...list, c])}><option value="">{t(list.length ? "ship.add_country" : "ship.everywhere")}</option>{countries(lang).filter((c) => !list.includes(c.value)).map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}</Select>
    {!!list.length && <ul className="chips">{list.map((c) => <li key={c}>{countryName(c, lang)}<button type="button" aria-label={t("ship.remove_country", { name: countryName(c, lang) })} onClick={() => setList(list.filter((x) => x !== c))}><Icon name="x" /></button></li>)}</ul>}
    <div className="two"><Input label={t("ship.price", { currency: s.currency })} inputMode="decimal" dir="ltr" value={f.price} onText={(price) => up({ price })} /><Input label={t("ship.free_over")} optional inputMode="decimal" dir="ltr" value={f.freeOver} onText={(freeOver) => up({ freeOver })} /></div>
    <div className="two"><Input label={t("ship.min")} optional type="number" min={0} max={365} dir="ltr" value={f.min} onText={(min) => up({ min })} /><Input label={t("ship.max")} optional type="number" min={0} max={365} dir="ltr" value={f.max} onText={(max) => up({ max })} /></div>
    <Check label={t("ship.active")} checked={f.active} onChange={(active) => up({ active })} />
    <ErrorNote error={go.error} /><Submit busy={go.busy}>{t(r ? "c.save" : "ship.add")}</Submit></form></Dialog>;
}
