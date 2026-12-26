import { useState } from "react";
import { can, endpoints as E, formatMoney, parseMoney, RATE_KINDS, type RateKind, type ShippingRate } from "@whsto/store-api";
import { days, join, plain } from "@whsto/store-shared";
import { store } from "../../lib/api";
import { useT } from "../../lib/i18n";
import { useDz } from "../../lib/place";
import { countries, countryName, useAction, useLoad } from "../../lib/util";
import { Check, Dialog, ErrorNote, Icon, Input, Load, onSubmit, Select, Submit, useToast } from "../../ui";
import type { Panel } from "./Manage";
import { Zones } from "./Zones";

export default function Shipping({ s, locked, lang }: Panel) {
  const { t } = useT(), params = { storeId: s.id }, l = useLoad(`ship${s.id}`, () => store.call(E.shippingRates, { params })), [edit, setEdit] = useState<ShippingRate | "new">(), write = !locked && can(s.role, "store.update");
  return <><div className="bar"><p>{t("ship.lead")}</p>{write && <button className="btn main" onClick={() => setEdit("new")}><Icon name="plus" />{t("ship.add")}</button>}</div>
    <Load of={l}>{(d) => d.items.length ? <ul className="lines">{d.items.map((r) => <Line key={r.id} r={r} storeId={s.id} write={write} edit={() => setEdit(r)} done={l.reload} />)}</ul> : <div className="empty"><p>{t("ship.empty")}</p></div>}</Load>
    {edit && <Form s={s} lang={lang} r={edit === "new" ? undefined : edit} close={() => setEdit(undefined)} done={l.reload} />}</>;
}
function Line({ r, storeId, write, edit, done }: { r: ShippingRate; storeId: string; write: boolean; edit(): void; done(): Promise<void> }) {
  const { t, lang } = useT(), dz = useDz(), toast = useToast(), del = useAction(async () => { if (!confirm(t("ship.delete_ask", { name: r.name }))) return; await store.call(E.deleteRate, { params: { storeId, rateId: r.id } }); toast(t("ship.deleted")); await done(); });
  return <li><div><b>{r.name}</b>{!r.active && <span className="tag">{t("ship.off")}</span>}<p>{r.zones.length ? join(dz?.zoneNames(r.zones, lang) ?? [], lang) : r.countries.length ? join(r.countries.map((c) => countryName(c, lang)), lang) : t("ship.everywhere")}</p>
    <p className="dim">{join([t(`ship.kind.${r.kind}`), r.price.amount ? formatMoney(r.price, lang) : t("cart.free"), r.freeOver && t("ship.free_from", { price: formatMoney(r.freeOver, lang) }), days(t, r)], lang)}</p><ErrorNote error={del.error} /></div>
    {write && <div className="acts"><button className="btn" onClick={edit}>{t("c.edit")}</button><button className="btn risk" disabled={del.busy} onClick={() => void del.run()}>{t("c.delete")}</button></div>}</li>;
}
type Area = "all" | "some" | "abroad";
function Form({ s, lang, r, close, done }: { s: Panel["s"]; lang: string; r?: ShippingRate; close(): void; done(): Promise<void> }) {
  const { t } = useT(), toast = useToast(), [f, set] = useState({ name: r?.name ?? t("ship.kind.home"), price: r ? plain(r.price) || "0" : "", freeOver: plain(r?.freeOver ?? null), min: r?.minDays?.toString() ?? "", max: r?.maxDays?.toString() ?? "", active: r?.active ?? true });
  const [list, setList] = useState<string[]>(r ? r.countries : [s.country]), up = (x: Partial<typeof f>) => set((p) => ({ ...p, ...x })), params = { storeId: s.id };
  const [kind, setKind] = useState<RateKind>(r?.kind ?? "home"), [zones, setZones] = useState(r?.zones ?? []), home = r ? r.countries.length === 1 && r.countries[0] === "DZ" : s.country === "DZ", [area, setArea] = useState<Area>(!home ? "abroad" : zones.length ? "some" : "all");
  // الاسم يتبع النوع ما لم يكتب البائع اسماً آخر
  const pickKind = (k: RateKind) => { if (!f.name.trim() || f.name === t(`ship.kind.${kind}`)) up({ name: t(`ship.kind.${k}`) }); setKind(k); };
  const pickArea = (a: Area) => { setArea(a); if (a === "abroad" && !r) setList([]); };
  const go = useAction(async () => {
    if (area === "some" && !zones.length) throw "area_required";
    const price = parseMoney(f.price, s.currency), freeOver = f.freeOver.trim() ? parseMoney(f.freeOver, s.currency) : null;
    if (price === null || (f.freeOver.trim() && !freeOver)) throw "price_invalid";
    if (!f.min !== !f.max || Number(f.min) > Number(f.max)) throw "days_invalid";
    const body = { name: f.name, kind, countries: area === "abroad" ? list : ["DZ"], zones: area === "some" ? zones : [], price, freeOver, minDays: f.min ? Number(f.min) : null, maxDays: f.max ? Number(f.max) : null, active: f.active };
    if (r) await store.call(E.updateRate, { params: { ...params, rateId: r.id }, body }); else await store.call(E.createRate, { params, body });
    toast(t("c.saved")); await done(); close();
  });
  return <Dialog title={t(r ? "ship.edit" : "ship.add")} onClose={close}><form className="form" onSubmit={onSubmit(go.run)}>
    <fieldset className="choices"><legend>{t("ship.kind")}</legend>{RATE_KINDS.map((k) => <label key={k}><input type="radio" name="kind" checked={kind === k} onChange={() => pickKind(k)} /><span>{t(`ship.kind.${k}`)}</span></label>)}</fieldset>
    <fieldset className="choices"><legend>{t("ship.area")}</legend>{(["all", "some", "abroad"] as const).map((a) => <label key={a}><input type="radio" name="area" checked={area === a} onChange={() => pickArea(a)} /><span>{t(`ship.area.${a}`)}</span></label>)}</fieldset>
    {area === "some" && <Zones value={zones} onChange={setZones} />}
    <Input label={t("ship.name")} hint={t("ship.name_hint")} maxLength={80} value={f.name} onText={(name) => up({ name })} />
    {area === "abroad" && <><Select label={t("ship.where")} hint={t("ship.where_hint")} optional value="" onText={(c) => c && setList([...list, c])}><option value="">{t(list.length ? "ship.add_country" : "ship.everywhere")}</option>{countries(lang).filter((c) => !list.includes(c.value)).map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}</Select>
    {!!list.length && <ul className="chips">{list.map((c) => <li key={c}>{countryName(c, lang)}<button type="button" aria-label={t("ship.remove_country", { name: countryName(c, lang) })} onClick={() => setList(list.filter((x) => x !== c))}><Icon name="x" /></button></li>)}</ul>}</>}
    <div className="two"><Input label={t("ship.price", { currency: s.currency })} inputMode="decimal" dir="ltr" value={f.price} onText={(price) => up({ price })} /><Input label={t("ship.free_over")} optional inputMode="decimal" dir="ltr" value={f.freeOver} onText={(freeOver) => up({ freeOver })} /></div>
    <div className="two"><Input label={t("ship.min")} optional type="number" min={0} max={365} dir="ltr" value={f.min} onText={(min) => up({ min })} /><Input label={t("ship.max")} optional type="number" min={0} max={365} dir="ltr" value={f.max} onText={(max) => up({ max })} /></div>
    <Check label={t("ship.active")} checked={f.active} onChange={(active) => up({ active })} />
    <ErrorNote error={go.error} /><Submit busy={go.busy}>{t(r ? "c.save" : "ship.add")}</Submit></form></Dialog>;
}
