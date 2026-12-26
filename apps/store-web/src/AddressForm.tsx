import { useState } from "react";
import { endpoints as E, type Address } from "@whsto/store-api";
import { phoneOf } from "@whsto/store-shared";
import { store } from "./lib/api";
import { useT } from "./lib/i18n";
import { usePlace } from "./lib/place";
import { countries, useAction } from "./lib/util";
import { CommunePick } from "./Places";
import { Check, Dialog, ErrorNote, Input, onSubmit, Select, Submit, useToast } from "./ui";

/** إضافة عنوان أو تعديله. dialog: في نافذة، وإلا داخل الصفحة. added: معرّف العنوان الجديد */
export function AddressForm({ a, dialog, close, done, added }: { a?: Address; dialog?: boolean; close(): void; done(): Promise<void>; added?(id: string): void }) {
  const { t, lang } = useT(), { place } = usePlace(), [f, set] = useState({ label: a?.label ?? "", recipient: a?.recipient ?? "", phone: a?.phone ?? "", country: a?.country ?? "DZ", region: a?.region ?? "", city: a?.city ?? "", postalCode: a?.postalCode ?? "", line1: a?.line1 ?? "", line2: a?.line2 ?? "" }), [def, setDef] = useState(a?.isDefault ?? false);
  const [commune, setCommune] = useState(a ? a.commune : place?.commune ?? null), dz = f.country === "DZ";
  const on = (k: keyof typeof f) => (v: string) => set((p) => ({ ...p, [k]: v })), nul = (s: string) => s.trim() || null, toast = useToast();
  const go = useAction(async () => {
    const phone = phoneOf(f.country, f.phone);
    if (!/^\+[1-9]\d{6,14}$/.test(phone)) throw "phone_invalid";
    const body = { ...f, phone, label: nul(f.label), ...(dz ? { commune, city: null, region: null } : { commune: null, city: nul(f.city), region: nul(f.region) }), postalCode: nul(f.postalCode), line2: nul(f.line2), isDefault: def };
    if (a) await store.call(E.updateAddress, { params: { id: a.id }, body }); else { const r = await store.call(E.createAddress, { body }); await done(); added?.(r.address.id); toast(t("c.saved")); close(); return; }
    toast(t("c.saved")); await done(); close();
  });
  const body = <form className="form" onSubmit={onSubmit(go.run)}>
    <Input label={t("addr.recipient")} value={f.recipient} onText={on("recipient")} autoComplete="name" maxLength={100} />
    <Input label={t("addr.phone")} hint={t("addr.phone_hint")} type="tel" value={f.phone} onText={on("phone")} autoComplete="tel" dir="ltr" maxLength={24} />
    <Select label={t("addr.country")} value={f.country} onText={on("country")}><option value="">{t("c.choose")}</option>{countries(lang).map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}</Select>
    {dz ? <CommunePick value={commune} onPick={(p) => setCommune(p?.commune ?? null)} />
      : <div className="two"><Input label={t("addr.city")} value={f.city} onText={on("city")} maxLength={100} /><Input label={t("addr.region")} optional value={f.region} onText={on("region")} maxLength={100} /></div>}
    <Input label={t("addr.line1")} value={f.line1} onText={on("line1")} autoComplete="address-line1" maxLength={200} />
    <Input label={t("addr.line2")} optional value={f.line2} onText={on("line2")} maxLength={200} />
    <div className="two"><Input label={t("addr.postal")} optional value={f.postalCode} onText={on("postalCode")} maxLength={20} dir="ltr" /><Input label={t("addr.label")} hint={t("addr.label_hint")} optional value={f.label} onText={on("label")} maxLength={40} /></div>
    {!a?.isDefault && <Check label={t("account.make_default")} checked={def} onChange={setDef} />}
    <ErrorNote error={go.error} /><Submit busy={go.busy}>{t(a ? "c.save" : "account.add_address")}</Submit>
  </form>;
  return dialog ? <Dialog title={t(a ? "account.edit_address" : "account.add_address")} onClose={close}>{body}</Dialog> : body;
}
