import { useState } from "react";
import { Link } from "react-router-dom";
import { endpoints as E, type Address } from "@whsto/store-api";
import { join } from "@whsto/store-shared";
import { AddressForm } from "../AddressForm";
import { store } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useT } from "../lib/i18n";
import { countries, countryName, currencies, useAction, useLoad } from "../lib/util";
import { Check, ErrorNote, Icon, Load, onSubmit, Select, Submit, useTitle, useToast } from "../ui";

export default function Account() {
  const { t } = useT(), { me, signOut } = useAuth(); useTitle(t("account.title"));
  const prefs = useLoad("prefs", () => store.call(E.shopper, {})), list = useLoad("addr", () => store.call(E.addresses, {})), [edit, setEdit] = useState<Address | "new">();
  return <div className="wrap narrow">
    <div className="bar"><h1>{t("account.title")}</h1><button className="btn" onClick={signOut}>{t("nav.logout")}</button></div>
    <p>{me!.displayName} <span className="dim" dir="ltr">@{me!.username}</span></p>
    <div className="acts"><Link className="btn" to="/orders"><Icon name="box" />{t("order.mine")}</Link><Link className="btn" to="/favorites"><Icon name="heart" />{t("fav.title")}</Link></div>
    <h2>{t("account.prefs")}</h2>
    <Load of={prefs}>{(d) => <Prefs init={d.shopper} />}</Load>
    <div className="bar"><h2>{t("account.addresses")}</h2><button className="btn" onClick={() => setEdit("new")}><Icon name="plus" />{t("account.add_address")}</button></div>
    <Load of={list}>{(d) => d.items.length ? <ul className="lines">{d.items.map((a) => <AddressLine key={a.id} a={a} edit={() => setEdit(a)} done={list.reload} />)}</ul> : <p className="dim">{t("account.no_addresses")}</p>}</Load>
    {edit && <AddressForm dialog a={edit === "new" ? undefined : edit} close={() => setEdit(undefined)} done={list.reload} />}
  </div>;
}
function Prefs({ init }: { init: { country: string | null; currency: string | null; marketingOptIn: boolean; reminders?: boolean; favAlerts?: boolean } }) {
  const { t, lang } = useT(), toast = useToast(), [f, set] = useState({ country: init.country ?? "", currency: init.currency ?? "", marketingOptIn: init.marketingOptIn, reminders: init.reminders ?? true, favAlerts: init.favAlerts ?? true });
  const go = useAction(async () => { await store.call(E.updateShopper, { body: { country: f.country || null, currency: f.currency || null, marketingOptIn: f.marketingOptIn, reminders: f.reminders, favAlerts: f.favAlerts } }); toast(t("c.saved")); });
  return <form className="form" onSubmit={onSubmit(go.run)}><div className="two">
    <Select label={t("account.country")} optional value={f.country} onText={(country) => set({ ...f, country })}><option value="">{t("c.choose")}</option>{countries(lang).map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}</Select>
    <Select label={t("account.currency")} optional value={f.currency} onText={(currency) => set({ ...f, currency })}><option value="">{t("c.choose")}</option>{currencies(lang).map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}</Select></div>
    <Check label={t("account.reminders")} checked={f.reminders} onChange={(reminders) => set({ ...f, reminders })} /><Check label={t("account.fav_alerts")} checked={f.favAlerts} onChange={(favAlerts) => set({ ...f, favAlerts })} />
    <Check label={t("account.marketing")} checked={f.marketingOptIn} onChange={(marketingOptIn) => set({ ...f, marketingOptIn })} />
    <ErrorNote error={go.error} /><Submit busy={go.busy}>{t("c.save")}</Submit></form>;
}
function AddressLine({ a, edit, done }: { a: Address; edit(): void; done(): Promise<void> }) {
  const { t, lang } = useT(), toast = useToast(), del = useAction(async () => { await store.call(E.deleteAddress, { params: { id: a.id } }); toast(t("account.address_deleted")); await done(); });
  return <li><div><b>{a.label ?? a.recipient}</b>{a.isDefault && <span className="tag">{t("account.default")}</span>}<p>{join([a.label && a.recipient, a.line1, a.line2, a.city, a.region, a.postalCode, countryName(a.country, lang)], lang)}</p><p className="dim"><bdi dir="ltr">{a.phone}</bdi></p><ErrorNote error={del.error} /></div>
    <div className="acts"><button className="btn" onClick={edit}>{t("c.edit")}</button><button className="btn risk" disabled={del.busy} onClick={() => void del.run()}>{t("c.delete")}</button></div></li>;
}
