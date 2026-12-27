import { router } from "expo-router";
import { useState } from "react";
import { endpoints as E } from "@whsto/store-api";
import { Gate } from "../components/shop";
import { Btn, Card, Check, ErrorNote, Load, Screen, Select, useOptions, useToast } from "../components/ui";
import { store } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useAction, useLoad } from "../lib/hooks";
import { countries, currencies, useT } from "../lib/i18n";

export default function Prefs() { const { t } = useT(), { me } = useAuth(), l = useLoad(`prefs${me?.id}`, async () => (me ? store.call(E.shopper, {}) : null)); return <Screen page title={t("account.prefs")}><Gate><Load of={l}>{(d) => d && <Form init={d.shopper} />}</Load></Gate></Screen>; }
function Form({ init }: { init: { country: string | null; currency: string | null; marketingOptIn: boolean; reminders?: boolean; favAlerts?: boolean } }) {
  const { t, lang } = useT(), toast = useToast(), [f, set] = useState({ country: init.country ?? "", currency: init.currency ?? "", marketingOptIn: init.marketingOptIn, reminders: init.reminders ?? true, favAlerts: init.favAlerts ?? true }), cs = useOptions(() => countries(lang), lang), ms = useOptions(() => currencies(lang), lang);
  const go = useAction(async () => { await store.call(E.updateShopper, { body: { country: f.country || null, currency: f.currency || null, marketingOptIn: f.marketingOptIn, reminders: f.reminders, favAlerts: f.favAlerts } }); toast(t("c.saved")); router.back(); });
  return <Card><Select label={t("account.country")} optional empty={t("c.none")} value={f.country} onChange={(country) => set({ ...f, country })} options={cs} /><Select label={t("account.currency")} optional empty={t("c.none")} value={f.currency} onChange={(currency) => set({ ...f, currency })} options={ms} />
    <Check label={t("account.reminders")} checked={f.reminders} onChange={(reminders) => set({ ...f, reminders })} /><Check label={t("account.fav_alerts")} checked={f.favAlerts} onChange={(favAlerts) => set({ ...f, favAlerts })} />
    <Check label={t("account.marketing")} checked={f.marketingOptIn} onChange={(marketingOptIn) => set({ ...f, marketingOptIn })} /><ErrorNote error={go.error} /><Btn kind="main" title={t("c.save")} busy={go.busy} onPress={() => void go.run()} /></Card>;
}
