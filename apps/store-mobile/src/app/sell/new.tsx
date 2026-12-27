import { router } from "expo-router";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { endpoints as E, formatMoney } from "@whsto/store-api";
import { ACCENTS, inkOn, LANGS, slugify, type Lang } from "@whsto/store-shared";
import { Gate, Unverified } from "../../components/shop";
import { Shopfront, type Front } from "../../components/Shopfront";
import { Btn, Check, ErrorNote, Field, Icon, Note, Row, Screen, Select, Txt, useOptions, useToast } from "../../components/ui";
import { store } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { WEB_URL } from "../../lib/config";
import { useAction, useLoad } from "../../lib/hooks";
import { countries, countryName, currencies, useT } from "../../lib/i18n";
import { useC } from "../../lib/theme";

const TEMPLATES = ["classic", "minimal", "bold"] as const;
export default function NewStore() { const { t } = useT(), { me } = useAuth(); return me ? <Form /> : <Screen title={t("sell.new")}><Gate>{null}</Gate></Screen>; }
function Form() {
  const { t, lang } = useT(), c = useC(), toast = useToast(), [f, set] = useState({ name: "", slug: "", country: "", currency: "", defaultLocale: lang }), [own, setOwn] = useState(false), [theme, setTheme] = useState<Front["theme"] & { accent: string }>({ template: "classic", accent: "#5b34c4" }), [market, setMarket] = useState(true), [onProfile, setOnProfile] = useState(true), plans = useLoad("plans", () => store.call(E.plans, {})).data, trial = plans?.items.find((p) => p.trial), from = plans?.items.find((p) => p.price)?.price;
  const cs = useOptions(() => countries(lang), lang), ms = useOptions(() => currencies(lang), lang), ok = f.name.trim().length >= 2 && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(f.slug) && f.slug.length >= 3 && f.country && f.currency;
  const go = useAction(async () => { const r = await store.call(E.createStore, { body: { ...f, name: f.name.trim(), theme, marketplaceVisible: market, showOnProfile: onProfile } }); toast(t("sell.created")); router.replace(`/sell/${r.store.id}`); router.push(`/sell/${r.store.id}/products/new`); });
  return <Screen title={t("sell.new")}><Unverified /><View style={{ backgroundColor: c.street, marginHorizontal: -16, padding: 20, paddingHorizontal: 56 }}><Shopfront store={{ slug: f.slug, name: f.name.trim() || t("sell.name_sample"), theme, logoUrl: null, coverUrl: null }} place={f.country ? countryName(f.country, lang) : undefined} /></View>
    {plans?.enabled && trial && <Note>{`${t("plan.new_store", { n: trial.days })}${from ? ` ${t("plan.new_from", { price: formatMoney(from, lang) })}` : ""}`}</Note>}
    <Field label={t("sell.name")} maxLength={80} value={f.name} onChangeText={(name) => set({ ...f, name, slug: own ? f.slug : slugify(name) })} />
    <Field label={t("sell.slug")} hint={`${t("sell.slug_hint")}\n\u2066${WEB_URL.replace(/^https?:\/\//, "")}/s/${f.slug || "..."}\u2069`} ltr autoCapitalize="none" autoCorrect={false} maxLength={48} value={f.slug} onChangeText={(v) => { setOwn(!!v); set({ ...f, slug: v.toLowerCase().replace(/\s+/g, "-") }); }} />
    <Select label={t("sell.country")} value={f.country} onChange={(country) => set({ ...f, country })} options={cs} /><Select label={t("sell.currency")} hint={t("sell.currency_hint")} value={f.currency} onChange={(currency) => set({ ...f, currency })} options={ms} />
    <Select label={t("sell.locale")} value={f.defaultLocale} onChange={(v) => set({ ...f, defaultLocale: v as Lang })} options={Object.entries(LANGS).map(([value, label]) => ({ value, label }))} />
    <View><Txt size={15} w={500}>{t("sell.template")}</Txt>{TEMPLATES.map((x) => <Check key={x} radio label={t(`sell.template.${x}`)} checked={theme.template === x} onChange={() => setTheme({ ...theme, template: x })} />)}</View>
    <View style={{ gap: 8 }}><Txt size={15} w={500}>{t("sell.accent")}</Txt><Row>{ACCENTS.map((a) => <Pressable key={a} accessibilityRole="radio" accessibilityLabel={`${t("sell.accent")} ${a}`} accessibilityState={{ checked: theme.accent === a }} onPress={() => setTheme({ ...theme, accent: a })} style={{ width: 44, height: 44, borderRadius: 8, backgroundColor: a, borderWidth: 1, borderColor: c.line, alignItems: "center", justifyContent: "center" }}>{theme.accent === a && <Icon name="check" color={inkOn(a)} />}</Pressable>)}</Row></View>
    <Check label={t("sell.market_toggle")} hint={t("sell.market_hint")} checked={market} onChange={setMarket} /><Check label={t("sell.profile_toggle")} hint={t("sell.profile_hint")} checked={onProfile} onChange={setOnProfile} /><ErrorNote error={go.error} /><Btn kind="main" title={t("sell.create")} busy={go.busy} disabled={!ok} onPress={() => void go.run()} /></Screen>;
}
