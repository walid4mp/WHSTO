import * as Clipboard from "expo-clipboard";
import { useMemo, useState } from "react";
import { Linking, Share, View } from "react-native";
import Svg, { Path, Rect } from "react-native-svg";
import { endpoints as E, formatMoney, type Coupon, type CouponTerms, type MerchantStore } from "@whsto/store-api";
import { COUPON, COUPON_DAYS, couponFacts, couponInput, couponTone, couponWorth, type CouponDraft } from "@whsto/store-shared";
import { qrPath } from "@whsto/store-shared/qr";
import { store } from "../lib/api";
import { WEB_URL } from "../lib/config";
import { useAction, useLoad } from "../lib/hooks";
import { useT } from "../lib/i18n";
import { useC } from "../lib/theme";
import { Btn, Check, Empty, ErrorNote, Field, Icon, IconBtn, Line, LinkTxt, Load, Row, Select, Sheet, Tag, Txt, useToast } from "./ui";

/** رابط المتجر الذي يعطيه البائع لزبائنه */
export function StoreLink({ s, live }: { s: MerchantStore; live: boolean }) {
  const { t } = useT(), c = useC(), toast = useToast(), [qr, setQr] = useState(false), url = `${WEB_URL}/s/${s.slug}`, text = `${s.name}\n${url}`, shown = `\u2066${url.replace(/^https?:\/\//, "")}\u2069`;
  const copy = async () => { await Clipboard.setStringAsync(url); toast(t("mylink.copied")); };
  return <View style={{ backgroundColor: c.soft, borderRadius: 12, padding: 14, gap: 8 }}><Txt w={700}>{t("mylink.title")}</Txt><Txt w={500} color={c.main} selectable>{shown}</Txt><Txt size={14} dim>{t(live ? "mylink.lead" : "mylink.off")}</Txt>
    <View style={{ flexDirection: "row", gap: 8 }}><Btn kind="main" icon="copy" title={t("mylink.copy")} onPress={() => void copy()} style={{ flex: 1 }} /><Btn icon="qr" title={t("mylink.qr")} onPress={() => setQr(true)} style={{ flex: 1 }} /></View>
    <View style={{ flexDirection: "row", gap: 8 }}><Btn icon="chat" title={t("mylink.whatsapp")} onPress={() => void Linking.openURL(`https://wa.me/?text=${encodeURIComponent(text)}`).catch(() => {})} style={{ flex: 1 }} /><Btn icon="share" title={t("c.share")} onPress={() => void Share.share({ message: text }).catch(() => {})} style={{ flex: 1 }} /></View>
    {qr && <Sheet title={s.name} close={() => setQr(false)}><Qr url={url} /><Txt center w={500}>{shown}</Txt><Txt center dim>{t("mylink.qr_lead")}</Txt></Sheet>}</View>;
}
function Qr({ url }: { url: string }) {
  const { t } = useT(), q = useMemo(() => qrPath(url), [url]);
  return <View accessible accessibilityRole="image" accessibilityLabel={t("mylink.qr")} style={{ alignSelf: "center", borderRadius: 8, overflow: "hidden" }}><Svg width={250} height={250} viewBox={`0 0 ${q.size} ${q.size}`}><Rect width={q.size} height={q.size} fill="#ffffff" /><Path d={q.d} fill="#000000" /></Svg></View>;
}

export function Coupons({ s, write }: { s: MerchantStore; write: boolean }) {
  const { t } = useT(), l = useLoad(`cp${s.id}`, () => store.call(E.coupons, { params: { storeId: s.id } }), true), [open, setOpen] = useState(false);
  return <><Txt dim>{t("coupon.lead")}</Txt>{write && <Btn kind="main" icon="plus" title={t("coupon.new")} onPress={() => setOpen(true)} />}<Load of={l}>{(d) => d.items.length ? <View>{d.items.map((c) => <Item key={c.id} c={c} storeId={s.id} write={write} done={l.reload} />)}</View> : <Empty text={t("coupon.none")} />}</Load>
    {open && <Form s={s} close={() => setOpen(false)} done={l.reload} />}</>;
}
function Item({ c, storeId, write, done }: { c: Coupon; storeId: string; write: boolean; done(): Promise<void> }) {
  const { t, lang } = useT(), tone = couponTone(c), flip = useAction(async () => { await store.call(E.setCoupon, { params: { storeId, couponId: c.id }, body: { active: !c.active } }); await done(); });
  return <Line><Row><Txt w={700} selectable>{`\u2066${c.code}\u2069`}</Txt><Tag tone={tone === "on" ? "good" : "plain"}>{t(`coupon.${tone}`)}</Tag></Row><Txt>{couponWorth(t, c, lang)}</Txt><Txt size={14} dim>{couponFacts(t, c, lang)}</Txt>{write && tone !== "over" && <LinkTxt onPress={() => void flip.run()}>{t(c.active ? "coupon.stop" : "coupon.start")}</LinkTxt>}<ErrorNote error={flip.error} /></Line>;
}
function Form({ s, close, done }: { s: MerchantStore; close(): void; done(): Promise<void> }) {
  const { t } = useT(), toast = useToast(), [f, set] = useState<CouponDraft>(COUPON), up = (x: Partial<CouponDraft>) => set((p) => ({ ...p, ...x })), cur = { currency: s.currency };
  const go = useAction(async () => { await store.call(E.createCoupon, { params: { storeId: s.id }, body: couponInput(f, s.currency) }); toast(t("c.saved")); await done(); close(); });
  return <Sheet title={t("coupon.new")} close={close}><Field label={t("coupon.code")} hint={t("coupon.code_hint")} ltr autoCapitalize="characters" autoCorrect={false} maxLength={40} value={f.code} onChangeText={(v) => up({ code: v.toUpperCase() })} />
    <View><Txt w={500}>{t("coupon.kind")}</Txt>{(["percent", "amount"] as const).map((k) => <Check key={k} radio label={t(`coupon.${k}`)} checked={f.kind === k} onChange={() => up({ kind: k, value: "" })} />)}</View>
    <Field label={t(`coupon.${f.kind}_v`, cur)} ltr inputMode="decimal" value={f.value} onChangeText={(value) => up({ value })} /><Field label={t("coupon.min", cur)} optional ltr inputMode="decimal" value={f.min} onChangeText={(min) => up({ min })} />
    <Field label={t("coupon.max")} hint={t("coupon.max_hint")} optional ltr inputMode="numeric" value={f.max} onChangeText={(max) => up({ max })} /><Select label={t("coupon.ends")} value={f.days} empty={t("coupon.ends_never")} onChange={(days) => up({ days })} options={COUPON_DAYS.map((d) => ({ value: String(d), label: t(`coupon.days_${d}`) }))} />
    <Txt size={14} dim>{t("coupon.fixed")}</Txt><ErrorNote error={go.error} /><Btn kind="main" title={t("coupon.create")} busy={go.busy} onPress={() => void go.run()} /></Sheet>;
}

/** في صفحة الشراء. الخصم المعروض محسوب بشروط القسيمة، والخادم يعيد حسابه عند الشراء */
export function CouponBox({ storeId, value, below, onChange }: { storeId: string; value?: CouponTerms; /** المجموع لا يبلغ حدها */ below: boolean; onChange(c?: CouponTerms): void }) {
  const { t, lang } = useT(), c = useC(), [open, setOpen] = useState(false), [code, setCode] = useState("");
  const go = useAction(async () => { if (code.trim()) { onChange((await store.call(E.checkCoupon, { body: { storeId, code } })).coupon); setCode(""); } });
  if (value) return <View style={{ flexDirection: "row", alignItems: "center", gap: 8, backgroundColor: c.note, borderRadius: 8, paddingStart: 12 }}><Icon name="tag" size={20} /><View style={{ flex: 1, paddingVertical: 8 }}><Txt w={700}>{`\u2066${value.code}\u2069`}</Txt><Txt size={14}>{couponWorth(t, value, lang)}</Txt>{below && <Txt size={14} color={c.bad}>{t("coupon.below", { v: formatMoney(value.min, lang) })}</Txt>}</View><IconBtn name="x" label={t("coupon.remove")} onPress={() => onChange()} /></View>;
  if (!open) return <LinkTxt onPress={() => setOpen(true)}>{t("coupon.have")}</LinkTxt>;
  return <View style={{ gap: 8 }}><View style={{ flexDirection: "row", gap: 8, alignItems: "flex-end" }}><View style={{ flex: 1 }}><Field label={t("coupon.code")} ltr autoFocus autoCapitalize="characters" autoCorrect={false} maxLength={40} value={code} onChangeText={(v) => setCode(v.toUpperCase())} onSubmitEditing={() => void go.run()} /></View><Btn title={t("coupon.apply")} busy={go.busy} disabled={!code.trim()} onPress={() => void go.run()} /></View><ErrorNote error={go.error} /></View>;
}
