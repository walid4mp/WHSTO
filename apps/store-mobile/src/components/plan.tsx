import * as Clipboard from "expo-clipboard";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { can, endpoints as E, formatMoney, PLAN_MONTHS, type MerchantStore, type Plan as PlanT, type StorePlan, type StoreStats } from "@whsto/store-api";
import { dateOnly, daysLeft, join, pick, planDue, planPerks, planTotal, STATS_DAYS, type Months } from "@whsto/store-shared";
import { store } from "../lib/api";
import { useAction, useLoad } from "../lib/hooks";
import { useT } from "../lib/i18n";
import { useC } from "../lib/theme";
import { Btn, Card, Empty, ErrorNote, Field, H, Icon, Line, LinkTxt, Load, Note, Row, Sheet, Tag, Txt, useToast } from "./ui";

function Seg<T extends number>({ value, items, onChange }: { value: T; items: readonly (readonly [NoInfer<T>, string])[]; onChange(v: T): void }) {
  const c = useC();
  return <View accessibilityRole="radiogroup" style={{ flexDirection: "row", borderWidth: 1, borderColor: c.line, borderRadius: 8, overflow: "hidden" }}>{items.map(([v, label]) => <Pressable key={v} accessibilityRole="radio" accessibilityState={{ checked: v === value }} onPress={() => onChange(v)} style={{ flex: 1, minHeight: 46, alignItems: "center", justifyContent: "center", backgroundColor: v === value ? c.main : undefined }}><Txt w={v === value ? 700 : 400} color={v === value ? c.onMain : c.ink}>{label}</Txt></Pressable>)}</View>;
}
function Used({ label, v }: { label: string; v: number }) { const c = useC(); return <View style={{ gap: 4 }}><Txt size={15}>{label}</Txt><View style={{ height: 8, borderRadius: 8, backgroundColor: c.line, overflow: "hidden" }}><View style={{ height: 8, borderRadius: 8, width: `${Math.min(100, v * 100)}%`, backgroundColor: v >= 1 ? c.gold : c.main }} /></View></View>; }

export function Plan({ s, locked }: { s: MerchantStore; locked: boolean }) {
  const { t, lang } = useT(), c = useC(), toast = useToast(), l = useLoad(`plan${s.id}`, () => store.call(E.storePlan, { params: { storeId: s.id } }), true), [months, setMonths] = useState<Months>(1), [pay, setPay] = useState<PlanT>(), owner = can(s.role, "store.money");
  return <Load of={l}>{(d) => {
    if (!d.enabled) return <Txt>{t("plan.free_now")}</Txt>;
    const now = d.current, wait = d.requests.some((r) => r.status === "pending");
    return <>
      {now && <Card style={{ backgroundColor: c.soft }}><H>{t("plan.current", { plan: pick(now.plan.name, lang) })}</H><Txt color={now.locked ? c.bad : undefined}>{now.locked ? t("plan.locked") : t("plan.until", { date: dateOnly(now.until, lang), n: daysLeft(now.until) })}</Txt><Used label={t("plan.used_products", { n: d.usage.products, max: now.plan.maxProducts })} v={d.usage.products / now.plan.maxProducts} /><Used label={t("plan.used_members", { n: d.usage.members, max: now.plan.maxMembers })} v={d.usage.members / now.plan.maxMembers} /></Card>}
      {wait && <Note>{t("plan.waiting")}</Note>}{!owner && <Txt dim>{t("plan.ask_owner")}</Txt>}
      {d.plans.length > 0 && <><H>{t("plan.choose")}</H><Seg value={months} onChange={(m) => setMonths(m)} items={PLAN_MONTHS.map((m) => [m, t(`plan.months_${m}`)] as const)} />
        {d.plans.map((p) => <Card key={p.id} style={{ backgroundColor: c.soft }}><Txt size={18} w={700}>{pick(p.name, lang)}</Txt><Row><Txt size={26} w={700} style={{ lineHeight: 38 }}>{formatMoney(planTotal(p, months), lang)}</Txt><Txt dim>{t(`plan.months_${months}`)}</Txt></Row>
          <View style={{ gap: 6 }}>{planPerks(t, p, lang).map((x) => <View key={x.text} accessible accessibilityLabel={x.on ? x.text : `${x.text} (${t("plan.not_in")})`} style={{ flexDirection: "row", gap: 8, alignItems: "center" }}><Icon name={x.on ? "check" : "x"} size={18} color={x.on ? c.good : c.dim} /><Txt dim={!x.on} style={x.on ? undefined : { textDecorationLine: "line-through" }}>{x.text}</Txt></View>)}</View>
          {owner && !wait && !locked && <Btn kind="main" title={t("plan.pick", { plan: pick(p.name, lang) })} onPress={() => setPay(p)} />}</Card>)}<Txt size={14} dim>{t("plan.keep")}</Txt></>}
      {d.requests.length > 0 && <View><H>{t("plan.history")}</H>{d.requests.map((r) => <Line key={r.id}><Row><Txt w={700}>{join([pick(r.plan.name, lang), t(`plan.months_${r.months as Months}`)], lang)}</Txt><Tag tone={r.status === "approved" ? "good" : r.status === "rejected" ? "bad" : "plain"}>{t(`plan.st.${r.status}`)}</Tag></Row><Txt size={14} dim>{join([formatMoney(r.amount, lang), r.reference, dateOnly(r.createdAt, lang)], lang)}</Txt>{r.reply && <Txt>{r.reply}</Txt>}</Line>)}</View>}
      {pay && <Pay s={s} p={pay} months={months} info={d.payInfo} close={() => setPay(undefined)} done={(x) => { l.set(x); setPay(undefined); toast(t("plan.sent")); }} />}</>;
  }}</Load>;
}
function Pay({ s, p, months, info, close, done }: { s: MerchantStore; p: PlanT; months: Months; info: string; close(): void; done(d: StorePlan): void }) {
  const { t, lang } = useT(), c = useC(), toast = useToast(), [reference, setRef] = useState(""), total = planTotal(p, months);
  const go = useAction(async () => done(await store.call(E.requestPlan, { params: { storeId: s.id }, body: { planId: p.id, months, total: total.amount, reference: reference.trim() } })));
  return <Sheet title={t("plan.pay_title", { plan: pick(p.name, lang) })} close={close}><Txt>{t("plan.pay_step", { total: formatMoney(total, lang) })}</Txt><View style={{ borderWidth: 1, borderColor: c.line, borderRadius: 8, padding: 14, gap: 4 }}><Txt w={500} selectable>{info}</Txt><LinkTxt onPress={() => void Clipboard.setStringAsync(info).then(() => toast(t("plan.copied")))}>{t("plan.copy")}</LinkTxt></View>
    <Field label={t("plan.reference")} hint={t("plan.reference_hint")} ltr autoCorrect={false} maxLength={80} value={reference} onChangeText={setRef} /><ErrorNote error={go.error} /><Btn kind="main" title={t("plan.send")} busy={go.busy} disabled={reference.trim().length < 3} onPress={() => void go.run()} /></Sheet>;
}
/** حين يقترب موعد الاشتراك أو ينتهي */
export function PlanNotice({ s, onGo }: { s: MerchantStore; onGo(): void }) { return planDue(s) ? <Due s={s} onGo={onGo} /> : null; }
function Due({ s, onGo }: { s: MerchantStore; onGo(): void }) {
  const { t, lang } = useT(), x = useLoad(`due${s.id}${s.planUntil}`, () => store.call(E.storePlan, { params: { storeId: s.id } }), true).data?.current;
  return x && (x.locked || daysLeft(x.until) <= 7) ? <Note bad={x.locked}><Txt>{x.locked ? t("plan.locked") : t("plan.ending", { date: dateOnly(x.until, lang) })}</Txt><LinkTxt onPress={onGo}>{t("plan.renew")}</LinkTxt></Note> : null;
}

export function Stats({ s }: { s: MerchantStore }) {
  const { t, lang } = useT(), [days, setDays] = useState<(typeof STATS_DAYS)[number]>(30), l = useLoad(`st${s.id}${days}`, () => store.call(E.storeStats, { params: { storeId: s.id }, query: { days } }), true);
  return <><Seg value={days} onChange={(d) => setDays(d)} items={STATS_DAYS.map((d) => [d, t(`stats.d${d}`)] as const)} /><Load of={l}>{(d) => { const money = (amount: number) => formatMoney({ amount, currency: d.currency }, lang), n = (v: number) => String(v); return <>
    <View style={{ flexDirection: "row", flexWrap: "wrap", rowGap: 16 }}>{([["sales", money], ["orders", n], ["units", n], ["cancelled", n]] as const).map(([k, f]) => <View key={k} style={{ width: "50%" }}><Txt size={15} dim>{t(`stats.${k}`)}</Txt><Txt size={22} w={700} style={{ lineHeight: 34 }}>{f(d.now[k])}</Txt><Txt size={14} dim>{t("stats.before", { v: f(d.before[k]) })}</Txt></View>)}</View>
    {d.now.orders ? <><Daily d={d} money={money} /><View><H>{t("stats.top")}</H>{d.top.map((p) => <Line key={p.productId}><View style={{ flexDirection: "row", justifyContent: "space-between", gap: 12 }}><View style={{ flex: 1 }}><Txt w={500}>{pick(p.title, lang, s.defaultLocale)}</Txt><Txt size={14} dim>{t("stats.sold", { n: p.units })}</Txt></View><Txt w={700}>{money(p.sales)}</Txt></View></Line>)}</View></> : <Empty text={t("stats.none")} />}<Txt size={14} dim>{t("stats.note")}</Txt></>; }}</Load></>;
}
function Daily({ d, money }: { d: StoreStats; money(n: number): string }) {
  const { t, lang } = useT(), c = useC(), top = Math.max(...d.daily.map((x) => x.sales)), best = d.daily.findLastIndex((x) => x.sales === top), [at, setAt] = useState<number>(), on = at ?? best, x = d.daily[on], day = (v: string) => dateOnly(`${v}T12:00:00Z`, lang);
  return <View style={{ gap: 6 }}><H>{t("stats.daily")}</H><Txt accessibilityLiveRegion="polite"><Txt w={700}>{money(x.sales)}</Txt>{`  ${day(x.day)}`}</Txt>
    <View style={{ flexDirection: "row", height: 150, borderBottomWidth: 1, borderColor: c.line }}>{d.daily.map((v, i) => <Pressable key={v.day} accessibilityRole="button" accessibilityLabel={`${day(v.day)}: ${money(v.sales)}`} onPress={() => setAt(i)} style={{ flex: 1, justifyContent: "flex-end", alignItems: "center", paddingHorizontal: d.daily.length > 60 ? 0.5 : 1 }}><View style={{ width: "100%", maxWidth: 24, height: `${v.sales ? Math.max(2, (v.sales / top) * 100) : 0}%`, borderTopLeftRadius: 4, borderTopRightRadius: 4, backgroundColor: c.main, opacity: i === on ? 1 : 0.55 }} /></Pressable>)}</View>
    <View style={{ flexDirection: "row", justifyContent: "space-between" }}><Txt size={14} dim>{day(d.daily[0].day)}</Txt><Txt size={14} dim>{day(d.daily.at(-1)!.day)}</Txt></View></View>;
}
