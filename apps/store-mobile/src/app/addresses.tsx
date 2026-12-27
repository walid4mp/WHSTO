import { useState } from "react";
import { endpoints as E, type Address } from "@whsto/store-api";
import { join } from "@whsto/store-shared";
import { AddressForm, Gate } from "../components/shop";
import { Btn, Card, Empty, ErrorNote, LinkTxt, Load, Row, Screen, Tag, Txt, useToast } from "../components/ui";
import { store } from "../lib/api";
import { useAuth } from "../lib/auth";
import { confirm } from "../lib/confirm";
import { useAction, useLoad } from "../lib/hooks";
import { countryName, useT } from "../lib/i18n";

export default function Addresses() { const { t } = useT(), { me } = useAuth(); return me ? <Inner key={me.id} /> : <Screen title={t("account.addresses")}><Gate>{null}</Gate></Screen>; }
function Inner() {
  const { t } = useT(), l = useLoad("addr", () => store.call(E.addresses, {}), true), [edit, setEdit] = useState<Address | "new">();
  return <Screen page title={t("account.addresses")} of={l} foot={<Btn kind="main" icon="plus" title={t("account.add_address")} onPress={() => setEdit("new")} />}><Load of={l}>{(d) => d.items.length ? <>{d.items.map((a) => <One key={a.id} a={a} edit={() => setEdit(a)} done={l.reload} />)}</> : <Empty text={t("account.no_addresses")} />}</Load>
    {edit && <AddressForm a={edit === "new" ? undefined : edit} close={() => setEdit(undefined)} done={l.reload} />}</Screen>;
}
function One({ a, edit, done }: { a: Address; edit(): void; done(): Promise<void> }) {
  const { t, lang } = useT(), toast = useToast(), del = useAction(async () => { if (!await confirm(a.label ?? a.recipient, t("c.delete"), t("c.cancel"))) return; await store.call(E.deleteAddress, { params: { id: a.id } }); toast(t("account.address_deleted")); await done(); });
  return <Card style={{ gap: 4 }}><Row><Txt w={700}>{a.label ?? a.recipient}</Txt>{a.isDefault && <Tag>{t("account.default")}</Tag>}</Row><Txt size={15}>{join([a.label && a.recipient, a.line1, a.line2, a.city, a.region, a.postalCode, countryName(a.country, lang)], lang)}</Txt><Txt size={14} dim>{`\u2066${a.phone}\u2069`}</Txt>
    <Row style={{ gap: 24 }}><LinkTxt onPress={edit}>{t("c.edit")}</LinkTxt><LinkTxt onPress={() => void del.run()}>{t("c.delete")}</LinkTxt></Row><ErrorNote error={del.error} /></Card>;
}
