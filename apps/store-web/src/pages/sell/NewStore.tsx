import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { endpoints as E, formatMoney } from "@whsto/store-api";
import { slugify } from "@whsto/store-shared";
import { store } from "../../lib/api";
import { LANGS, useT, type Lang } from "../../lib/i18n";
import { countries, countryName, currencies, useAction, useLoad } from "../../lib/util";
import { Shopfront } from "../../Shopfront";
import { Check, ErrorNote, Input, onSubmit, Select, Submit, useTitle, useToast } from "../../ui";
import { Look, type Theme } from "./Look";

export default function NewStore() {
  const { t, lang } = useT(), nav = useNavigate(), toast = useToast(); useTitle(t("sell.new"));
  const [f, set] = useState({ name: "", slug: "", country: "", currency: "", defaultLocale: lang as Lang }), [own, setOwn] = useState(false), [theme, setTheme] = useState<Theme>({ template: "classic", accent: "#5b34c4" }), [market, setMarket] = useState(true), [onProfile, setOnProfile] = useState(true), plans = useLoad("plans", () => store.call(E.plans, {})).data, trial = plans?.items.find((p) => p.trial), from = plans?.items.find((p) => p.price)?.price;
  const go = useAction(async () => { const r = await store.call(E.createStore, { body: { ...f, theme, marketplaceVisible: market, showOnProfile: onProfile } }); toast(t("sell.created")); nav(`/sell/${r.store.id}/products/new`, { replace: true }); });
  return <div className="wrap split"><form className="form" onSubmit={onSubmit(go.run)}>
    <h1>{t("sell.new")}</h1>
    {plans?.enabled && trial && <p className="note">{t("plan.new_store", { n: trial.days })}{from && <> {t("plan.new_from", { price: formatMoney(from, lang) })}</>}</p>}
    <Input label={t("sell.name")} value={f.name} minLength={2} maxLength={80} onText={(name) => set({ ...f, name, slug: own ? f.slug : slugify(name) })} />
    <Input label={t("sell.slug")} hint={<>{t("sell.slug_hint")}<br /><bdi dir="ltr">{location.host}/s/{f.slug || "..."}</bdi></>} value={f.slug} dir="ltr" autoCapitalize="none" minLength={3} maxLength={48} pattern="[a-z0-9]+(-[a-z0-9]+)*" onText={(v) => { setOwn(!!v); set({ ...f, slug: v.toLowerCase().replace(/\s+/g, "-") }); }} />
    <div className="two"><Select label={t("sell.country")} value={f.country} onText={(country) => set({ ...f, country })}><option value="">{t("c.choose")}</option>{countries(lang).map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}</Select>
      <Select label={t("sell.currency")} hint={t("sell.currency_hint")} value={f.currency} onText={(currency) => set({ ...f, currency })}><option value="">{t("c.choose")}</option>{currencies(lang).map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}</Select></div>
    <Select label={t("sell.locale")} value={f.defaultLocale} onText={(v) => set({ ...f, defaultLocale: v as Lang })}>{Object.entries(LANGS).map(([k, n]) => <option key={k} value={k}>{n}</option>)}</Select>
    <Look slug={f.slug} theme={theme} onChange={setTheme} />
    <Check label={t("sell.market_toggle")} hint={t("sell.market_hint")} checked={market} onChange={setMarket} />
    <Check label={t("sell.profile_toggle")} hint={t("sell.profile_hint")} checked={onProfile} onChange={setOnProfile} />
    <ErrorNote error={go.error} /><Submit busy={go.busy}>{t("sell.create")}</Submit>
  </form><aside><Shopfront store={{ slug: f.slug, name: f.name || t("sell.name_sample"), theme, logoUrl: null, coverUrl: null }} place={f.country ? countryName(f.country, lang) : undefined} /></aside></div>;
}
