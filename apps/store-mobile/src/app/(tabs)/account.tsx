import { router } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { endpoints as E, type Address } from "@whsto/store-api";
import { join, LANGS, type Lang } from "@whsto/store-shared";
import { AddressForm, Gate, Unverified } from "../../components/shop";
import { Btn, Check, ErrorNote, H, IconBtn, Line, LinkTxt, Load, Row, Screen, Select, Tag, Txt, useOptions, useToast } from "../../components/ui";
import { store } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { confirm } from "../../lib/confirm";
import { useAction, useLoad } from "../../lib/hooks";
import { countries, countryName, currencies, useT } from "../../lib/i18n";

export default function Account() {
  const { t, lang, setLang } = useT(), { me, waiting } = useAuth();
  return <Screen back={false} title={t("account.title")} right={me && <IconBtn name="bell" label={t("nav.notifications")} onPress={() => router.push("/notifications")} />}>
    {me ? <Mine key={me.id} /> : <><Gate>{null}</Gate>{!waiting && <Btn title={t("auth.register")} onPress={() => router.push("/register")} />}</>}
    <Select label={t("nav.language")} value={lang} onChange={(v) => setLang(v as Lang)} options={Object.entries(LANGS).map(([value, label]) => ({ value, label }))} /></Screen>;
}
function Mine() {
  const { t } = useT(), { me, signOut } = useAuth(), prefs = useLoad("prefs", () => store.call(E.shopper, {})), list = useLoad("addr", () => store.call(E.addresses, {}), true), [edit, setEdit] = useState<Address | "new">(), out = useAction(signOut);
  return <><View><Txt w={700}>{me!.displayName}</Txt><Txt dim>{`\u2066@${me!.username}\u2069`}</Txt></View><Unverified /><Btn icon="chat" title={t("chat.title")} onPress={() => router.push("/chats")} />
    <Row style={{ justifyContent: "space-between" }}><H>{t("account.addresses")}</H><LinkTxt onPress={() => setEdit("new")}>{t("account.add_address")}</LinkTxt></Row>
    <Load of={list}>{(d) => d.items.length ? <View>{d.items.map((a) => <AddressLine key={a.id} a={a} edit={() => setEdit(a)} done={list.reload} />)}</View> : <Txt dim>{t("account.no_addresses")}</Txt>}</Load>
    <H>{t("account.prefs")}</H><Load of={prefs}>{(d) => <Prefs init={d.shopper} />}</Load><Btn kind="risk" title={t("nav.logout")} busy={out.busy} onPress={() => void out.run()} />
    {edit && <AddressForm a={edit === "new" ? undefined : edit} close={() => setEdit(undefined)} done={list.reload} />}</>;
}
function Prefs({ init }: { init: { country: string | null; currency: string | null; marketingOptIn: boolean } }) {
  const { t, lang } = useT(), toast = useToast(), [f, set] = useState({ country: init.country ?? "", currency: init.currency ?? "", marketingOptIn: init.marketingOptIn }), cs = useOptions(() => countries(lang), lang), ms = useOptions(() => currencies(lang), lang);
  const go = useAction(async () => { await store.call(E.updateShopper, { body: { country: f.country || null, currency: f.currency || null, marketingOptIn: f.marketingOptIn } }); toast(t("c.saved")); });
  return <View style={{ gap: 14 }}><Select label={t("account.country")} optional empty={t("c.none")} value={f.country} onChange={(country) => set({ ...f, country })} options={cs} /><Select label={t("account.currency")} optional empty={t("c.none")} value={f.currency} onChange={(currency) => set({ ...f, currency })} options={ms} />
    <Check label={t("account.marketing")} checked={f.marketingOptIn} onChange={(marketingOptIn) => set({ ...f, marketingOptIn })} /><ErrorNote error={go.error} /><Btn title={t("c.save")} busy={go.busy} onPress={() => void go.run()} /></View>;
}
function AddressLine({ a, edit, done }: { a: Address; edit(): void; done(): Promise<void> }) {
  const { t, lang } = useT(), toast = useToast(), del = useAction(async () => { if (!await confirm(a.label ?? a.recipient, t("c.delete"), t("c.cancel"))) return; await store.call(E.deleteAddress, { params: { id: a.id } }); toast(t("account.address_deleted")); await done(); });
  return <Line><Row><Txt w={700}>{a.label ?? a.recipient}</Txt>{a.isDefault && <Tag>{t("account.default")}</Tag>}</Row><Txt size={15}>{join([a.label && a.recipient, a.line1, a.line2, a.city, a.region, a.postalCode, countryName(a.country, lang)], lang)}</Txt><Txt size={14} dim>{`\u2066${a.phone}\u2069`}</Txt>
    <Row style={{ gap: 24 }}><LinkTxt onPress={edit}>{t("c.edit")}</LinkTxt><LinkTxt onPress={() => void del.run()}>{t("c.delete")}</LinkTxt></Row><ErrorNote error={del.error} /></Line>;
}
