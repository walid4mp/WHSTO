import { useState } from "react";
import { View } from "react-native";
import { endpoints as E, formatMoney, parseMoney, RATE_KINDS, type MerchantStore, type RateKind, type ShippingRate } from "@whsto/store-api";
import { dateTime, days, join, plain } from "@whsto/store-shared";
import { zoneNames } from "@whsto/store-shared/place";
import { store } from "../lib/api";
import { confirm } from "../lib/confirm";
import { useAction, usePages, type Loaded } from "../lib/hooks";
import { countries, countryName, useT } from "../lib/i18n";
import { ZonePick } from "./places";
import { Btn, Check, Empty, ErrorNote, Field, H, Line, LinkTxt, Load, More, Row, Select, Sheet, Tag, Txt, useOptions, useToast } from "./ui";

export function Appeal({ storeId, productId }: { storeId: string; productId?: string }) {
  const { t } = useT(), toast = useToast(), [open, setOpen] = useState(false), [details, setDetails] = useState(""), go = useAction(async () => { await store.call(E.appeal, { params: { storeId }, body: { productId, details } }); toast(t("appeal.sent")); setOpen(false); });
  return <><LinkTxt onPress={() => setOpen(true)}>{t("appeal.open")}</LinkTxt>{open && <Sheet title={t("appeal.open")} close={() => setOpen(false)}><Field label={t("appeal.details")} hint={t("appeal.hint")} multiline maxLength={1000} value={details} onChangeText={setDetails} /><ErrorNote error={go.error} /><Btn kind="main" title={t("appeal.send")} busy={go.busy} disabled={details.trim().length < 10} onPress={() => void go.run()} /></Sheet>}</>;
}

export function Shipping({ s, write, of: l }: { s: MerchantStore; write: boolean; of: Loaded<{ items: ShippingRate[] }> }) {
  const { t } = useT(), [edit, setEdit] = useState<ShippingRate | "new">();
  return <><Txt dim>{t("ship.lead")}</Txt>{write && <Btn kind="main" icon="plus" title={t("ship.add")} onPress={() => setEdit("new")} />}<Load of={l}>{(d) => d.items.length ? <View>{d.items.map((r) => <Rate key={r.id} r={r} storeId={s.id} edit={write ? () => setEdit(r) : undefined} done={l.reload} />)}</View> : <Empty text={t("ship.empty")} />}</Load>
    {edit && <RateForm s={s} r={edit === "new" ? undefined : edit} close={() => setEdit(undefined)} done={l.reload} />}</>;
}
function Rate({ r, storeId, edit, done }: { r: ShippingRate; storeId: string; edit?(): void; done(): Promise<void> }) {
  const { t, lang } = useT(), toast = useToast(), del = useAction(async () => { if (!await confirm(t("ship.delete_ask", { name: r.name }), t("c.delete"), t("c.cancel"))) return; await store.call(E.deleteRate, { params: { storeId, rateId: r.id } }); toast(t("ship.deleted")); await done(); });
  return <Line><Row><Txt w={700}>{r.name}</Txt>{!r.active && <Tag>{t("ship.off")}</Tag>}</Row><Txt>{r.zones.length ? join(zoneNames(r.zones, lang), lang) : r.countries.length ? join(r.countries.map((x) => countryName(x, lang)), lang) : t("ship.everywhere")}</Txt><Txt size={14} dim>{join([t(`ship.kind.${r.kind}`), r.price.amount ? formatMoney(r.price, lang) : t("cart.free"), r.freeOver && t("ship.free_from", { price: formatMoney(r.freeOver, lang) }), days(t, r)], lang)}</Txt>
    {edit && <Row style={{ gap: 24 }}><LinkTxt onPress={edit}>{t("c.edit")}</LinkTxt><LinkTxt onPress={() => void del.run()}>{t("c.delete")}</LinkTxt></Row>}<ErrorNote error={del.error} /></Line>;
}
function RateForm({ s, r, close, done }: { s: MerchantStore; r?: ShippingRate; close(): void; done(): Promise<void> }) {
  const { t, lang } = useT(), toast = useToast(), [f, set] = useState({ name: r?.name ?? t("ship.kind.home"), price: r ? plain(r.price) || "0" : "", freeOver: plain(r?.freeOver ?? null), min: r?.minDays?.toString() ?? "", max: r?.maxDays?.toString() ?? "" }), [active, setActive] = useState(r?.active ?? true), [kind, setKind] = useState<RateKind>(r?.kind ?? "home"), [zones, setZones] = useState(r?.zones ?? []), [area, setArea] = useState<"all" | "some" | "abroad">(!(r ? r.countries.length === 1 && r.countries[0] === "DZ" : s.country === "DZ") ? "abroad" : r?.zones.length ? "some" : "all"), [list, setList] = useState<string[]>(r ? r.countries : [s.country]);
  const on = (k: keyof typeof f) => ({ value: f[k], onChangeText: (v: string) => set((p) => ({ ...p, [k]: v })) }), all = useOptions(() => countries(lang), lang), params = { storeId: s.id };
  // الاسم يتبع النوع ما لم يكتب البائع اسماً آخر
  const pickKind = (k: RateKind) => { if (!f.name.trim() || f.name === t(`ship.kind.${kind}`)) set((p) => ({ ...p, name: t(`ship.kind.${k}`) })); setKind(k); };
  const go = useAction(async () => {
    if (area === "some" && !zones.length) throw "area_required";
    const price = parseMoney(f.price, s.currency), freeOver = f.freeOver.trim() ? parseMoney(f.freeOver, s.currency) : null;
    if (price === null || (f.freeOver.trim() && !freeOver)) throw "price_invalid";
    if (!f.min !== !f.max || Number(f.min) > Number(f.max)) throw "days_invalid";
    const body = { name: f.name, kind, countries: area === "abroad" ? list : ["DZ"], zones: area === "some" ? zones : [], price, freeOver, minDays: f.min ? Number(f.min) : null, maxDays: f.max ? Number(f.max) : null, active };
    if (r) await store.call(E.updateRate, { params: { ...params, rateId: r.id }, body }); else await store.call(E.createRate, { params, body });
    toast(t("c.saved")); await done(); close();
  });
  return <Sheet title={t(r ? "ship.edit" : "ship.add")} close={close}><View><Txt w={500}>{t("ship.kind")}</Txt>{RATE_KINDS.map((k) => <Check key={k} radio label={t(`ship.kind.${k}`)} checked={kind === k} onChange={() => pickKind(k)} />)}</View>
    <View><Txt w={500}>{t("ship.area")}</Txt>{(["all", "some", "abroad"] as const).map((k) => <Check key={k} radio label={t(`ship.area.${k}`)} checked={area === k} onChange={() => { setArea(k); if (k === "abroad" && !r) setList([]); }} />)}</View>{area === "some" && <ZonePick value={zones} onChange={setZones} />}
    <Field label={t("ship.name")} hint={t("ship.name_hint")} maxLength={80} {...on("name")} />
    {area === "abroad" && <><Select label={t("ship.where")} hint={t("ship.where_hint")} optional value="" empty={t(list.length ? "ship.add_country" : "ship.everywhere")} onChange={(x) => x && setList([...list, x])} options={all.filter((x) => !list.includes(x.value))} />
    {list.map((x) => <Row key={x} style={{ justifyContent: "space-between" }}><Txt>{countryName(x, lang)}</Txt><LinkTxt onPress={() => setList(list.filter((y) => y !== x))}>{t("c.remove")}</LinkTxt></Row>)}</>}
    <Field label={t("ship.price", { currency: s.currency })} ltr keyboardType="decimal-pad" {...on("price")} /><Field label={t("ship.free_over")} optional ltr keyboardType="decimal-pad" {...on("freeOver")} /><Field label={t("ship.min")} optional ltr keyboardType="number-pad" maxLength={3} {...on("min")} /><Field label={t("ship.max")} optional ltr keyboardType="number-pad" maxLength={3} {...on("max")} />
    <Check label={t("ship.active")} checked={active} onChange={setActive} /><ErrorNote error={go.error} /><Btn kind="main" title={t(r ? "c.save" : "ship.add")} busy={go.busy} disabled={!f.name.trim()} onPress={() => void go.run()} /></Sheet>;
}

const REASONS = ["restock", "correction", "damage", "return"] as const;
export function StockSheet({ storeId, variantId, onHand, canEdit, close, done }: { storeId: string; variantId: string; onHand: number; canEdit: boolean; close(): void; done(n: number): void }) {
  const { t, lang } = useT(), toast = useToast(), params = { storeId, variantId }, [f, set] = useState({ delta: "", note: "" }), [minus, setMinus] = useState(false), [reason, setReason] = useState<string>("restock"), log = usePages(variantId, (cursor) => store.call(E.stockMovements, { params, query: { cursor, limit: 10 } })), n = Number(f.delta);
  const go = useAction(async () => { const r = await store.call(E.adjustStock, { params, body: { delta: minus ? -n : n, reason: reason as (typeof REASONS)[number], note: f.note.trim() || undefined } }); done(r.stock); set({ delta: "", note: "" }); toast(t("stock.adjusted", { n: r.stock })); await log.reload(); });
  return <Sheet title={t("prod.on_hand", { n: onHand })} close={close}>{canEdit && <>{/* لوحة الأرقام في iOS بلا إشارة ناقص */}<Row style={{ gap: 24 }}><Check radio label={<Txt>{t("cart.moreq")}</Txt>} checked={!minus} onChange={() => setMinus(false)} /><Check radio label={<Txt>{t("cart.less")}</Txt>} checked={minus} onChange={() => setMinus(true)} /></Row><Field label={t("prod.stock")} ltr keyboardType="number-pad" maxLength={6} value={f.delta} onChangeText={(delta) => set({ ...f, delta: delta.replace(/\D/g, "") })} />
    <Select label={t("stock.reason")} value={reason} onChange={setReason} options={REASONS.map((r) => ({ value: r, label: t(`stock.r.${r}`) }))} /><Field label={t("stock.note")} optional maxLength={300} value={f.note} onChangeText={(note) => set({ ...f, note })} /><ErrorNote error={go.error} /><Btn kind="main" title={t("stock.adjust")} busy={go.busy} disabled={!n} onPress={() => void go.run()} /></>}
    <H size={18}>{t("stock.history")}</H><Load of={log}>{(d) => <View>{d.items.map((m) => <Line key={m.id} style={{ gap: 2 }}><Txt><Txt w={700}>{`\u2066${m.delta > 0 ? "+" : ""}${m.delta}\u2069`}</Txt> {t(`stock.r.${m.reason}`)}</Txt>{m.note && <Txt>{m.note}</Txt>}<Txt size={14} dim>{dateTime(m.createdAt, lang)}</Txt></Line>)}</View>}</Load><More of={log} /></Sheet>;
}
