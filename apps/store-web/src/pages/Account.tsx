import { useState } from "react";
import { endpoints as E, type Address } from "@whsto/store-api";
import { store } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useT } from "../lib/i18n";
import { countries, countryName, currencies, useAction, useLoad } from "../lib/util";
import { Check, Dialog, ErrorNote, Icon, Input, Load, onSubmit, Select, Submit, useTitle, useToast } from "../ui";

export default function Account() {
  const { t } = useT(), { me, signOut } = useAuth(); useTitle(t("account.title"));
  const prefs = useLoad("prefs", () => store.call(E.shopper, {})), list = useLoad("addr", () => store.call(E.addresses, {})), [edit, setEdit] = useState<Address | "new">();
  return <div className="wrap narrow">
    <div className="bar"><h1>{t("account.title")}</h1><button className="btn" onClick={signOut}>{t("nav.logout")}</button></div>
    <p>{me!.displayName} <span className="dim" dir="ltr">@{me!.username}</span></p>
    <h2>{t("account.prefs")}</h2>
    <Load of={prefs}>{(d) => <Prefs init={d.shopper} />}</Load>
    <div className="bar"><h2>{t("account.addresses")}</h2><button className="btn" onClick={() => setEdit("new")}><Icon name="plus" />{t("account.add_address")}</button></div>
    <Load of={list}>{(d) => d.items.length ? <ul className="lines">{d.items.map((a) => <AddressLine key={a.id} a={a} edit={() => setEdit(a)} done={list.reload} />)}</ul> : <p className="dim">{t("account.no_addresses")}</p>}</Load>
    {edit && <AddressForm a={edit === "new" ? undefined : edit} close={() => setEdit(undefined)} done={list.reload} />}
  </div>;
}
function Prefs({ init }: { init: { country: string | null; currency: string | null; marketingOptIn: boolean } }) {
  const { t, lang } = useT(), toast = useToast(), [f, set] = useState({ country: init.country ?? "", currency: init.currency ?? "", marketingOptIn: init.marketingOptIn });
  const go = useAction(async () => { await store.call(E.updateShopper, { body: { country: f.country || null, currency: f.currency || null, marketingOptIn: f.marketingOptIn } }); toast(t("c.saved")); });
  return <form className="form" onSubmit={onSubmit(go.run)}><div className="two">
    <Select label={t("account.country")} optional value={f.country} onText={(country) => set({ ...f, country })}><option value="">{t("c.choose")}</option>{countries(lang).map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}</Select>
    <Select label={t("account.currency")} optional value={f.currency} onText={(currency) => set({ ...f, currency })}><option value="">{t("c.choose")}</option>{currencies(lang).map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}</Select></div>
    <Check label={t("account.marketing")} checked={f.marketingOptIn} onChange={(marketingOptIn) => set({ ...f, marketingOptIn })} />
    <ErrorNote error={go.error} /><Submit busy={go.busy}>{t("c.save")}</Submit></form>;
}
function AddressLine({ a, edit, done }: { a: Address; edit(): void; done(): Promise<void> }) {
  const { t, lang } = useT(), toast = useToast(), del = useAction(async () => { await store.call(E.deleteAddress, { params: { id: a.id } }); toast(t("account.address_deleted")); await done(); });
  return <li><div><b>{a.label ?? a.recipient}</b>{a.isDefault && <span className="tag">{t("account.default")}</span>}<p>{[a.label && a.recipient, a.line1, a.line2, a.city, a.region, a.postalCode, countryName(a.country, lang)].filter(Boolean).join(lang === "ar" ? "، " : ", ")}</p><p className="dim"><bdi dir="ltr">{a.phone}</bdi></p><ErrorNote error={del.error} /></div>
    <div className="acts"><button className="btn" onClick={edit}>{t("c.edit")}</button><button className="btn risk" disabled={del.busy} onClick={() => void del.run()}>{t("c.delete")}</button></div></li>;
}
function AddressForm({ a, close, done }: { a?: Address; close(): void; done(): Promise<void> }) {
  const { t, lang } = useT(), [f, set] = useState({ label: a?.label ?? "", recipient: a?.recipient ?? "", phone: a?.phone ?? "+", country: a?.country ?? "", region: a?.region ?? "", city: a?.city ?? "", postalCode: a?.postalCode ?? "", line1: a?.line1 ?? "", line2: a?.line2 ?? "" }), [def, setDef] = useState(a?.isDefault ?? false);
  const on = (k: keyof typeof f) => (v: string) => set((p) => ({ ...p, [k]: v })), nul = (s: string) => s.trim() || null, toast = useToast();
  const go = useAction(async () => {
    const body = { ...f, phone: f.phone.replace(/[\s()-]/g, ""), label: nul(f.label), region: nul(f.region), postalCode: nul(f.postalCode), line2: nul(f.line2), isDefault: def };
    if (a) await store.call(E.updateAddress, { params: { id: a.id }, body }); else await store.call(E.createAddress, { body });
    toast(t("c.saved")); await done(); close();
  });
  return <Dialog title={t(a ? "account.edit_address" : "account.add_address")} onClose={close}><form className="form" onSubmit={onSubmit(go.run)}>
    <Input label={t("addr.recipient")} value={f.recipient} onText={on("recipient")} autoComplete="name" maxLength={100} />
    <Input label={t("addr.phone")} type="tel" value={f.phone} onText={on("phone")} autoComplete="tel" dir="ltr" pattern="\+[1-9][0-9 \(\)\-]{6,20}" />
    <Select label={t("addr.country")} value={f.country} onText={on("country")}><option value="">{t("c.choose")}</option>{countries(lang).map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}</Select>
    <div className="two"><Input label={t("addr.city")} value={f.city} onText={on("city")} maxLength={100} /><Input label={t("addr.region")} optional value={f.region} onText={on("region")} maxLength={100} /></div>
    <Input label={t("addr.line1")} value={f.line1} onText={on("line1")} autoComplete="address-line1" maxLength={200} />
    <Input label={t("addr.line2")} optional value={f.line2} onText={on("line2")} maxLength={200} />
    <div className="two"><Input label={t("addr.postal")} optional value={f.postalCode} onText={on("postalCode")} maxLength={20} dir="ltr" /><Input label={t("addr.label")} hint={t("addr.label_hint")} optional value={f.label} onText={on("label")} maxLength={40} /></div>
    {!a?.isDefault && <Check label={t("account.make_default")} checked={def} onChange={setDef} />}
    <ErrorNote error={go.error} /><Submit busy={go.busy}>{t(a ? "c.save" : "account.add_address")}</Submit>
  </form></Dialog>;
}
