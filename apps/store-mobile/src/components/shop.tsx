import { Image } from "expo-image";
import { router, usePathname } from "expo-router";
import { useState, type ReactNode } from "react";
import { Linking, Pressable, View } from "react-native";
import { awaitsPayment, endpoints as E, formatMoney, MAX_QTY, REPORT_REASONS, type Address, type Order, type OrderStatus, type PublicStore } from "@whsto/store-api";
import { accentOf, dateTime, days, distanceText, eventText, inkOn, join, kmBetween, options, orderTone, payText, phoneOf, pick } from "@whsto/store-shared";
import { store } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useAction } from "../lib/hooks";
import { countries, countryName, useT } from "../lib/i18n";
import { usePlace } from "../lib/place";
import { useC } from "../lib/theme";
import { CommunePick } from "./places";
import { Btn, Check, Empty, ErrorNote, Field, H, Icon, Img, Line, LinkTxt, Load, Note, Row, Score, Select, Sheet, Sum, Tag, Txt, useOptions, useToast } from "./ui";

/** ما يحتاج حساباً. من خرج يرى زر الدخول، ومن لم يصل حسابه بعد يرى إعادة المحاولة */
export function Gate({ children }: { children: ReactNode }) {
  const { t } = useT(), { me, waiting, reload } = useAuth(), path = usePathname(), go = useAction(reload);
  if (me) return <>{children}</>;
  if (waiting) return <Load of={{ data: undefined, error: go.error, reload: async () => { await go.run(); } }}>{() => null}</Load>;
  return <Empty text={t("auth.needed")} action={t("auth.login")} onAction={() => router.push({ pathname: "/login", params: { next: path } })} />;
}

/** سطر متجر في قائمة: شعاره بلونه، ومكانه، وتقييمه */
export function StoreLine({ s, from }: { s: PublicStore; from?: { lat: number; lng: number } | null }) {
  const { t, lang, rtl } = useT(), c = useC(), a = accentOf(s);
  return <Pressable accessibilityRole="link" accessibilityLabel={s.name} onPress={() => router.push(`/s/${s.slug}`)} style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 68, borderBottomWidth: 1, borderColor: c.line, opacity: pressed ? 0.7 : 1 })}>
    <Badge name={s.name} logo={s.logoUrl} accent={a} size={46} /><View style={{ flex: 1 }}><Txt w={700} numberOfLines={1}>{s.name}</Txt><Row style={{ gap: 8 }}><Score value={s.rating.average} count={s.rating.count} /><Txt size={13} dim numberOfLines={1}>{from && s.location ? distanceText(t, kmBetween(from, s.location)) : countryName(s.country, lang)}</Txt></Row></View><Icon name="next" flip={rtl} size={18} color={c.dim} /></Pressable>;
}
export const Badge = ({ name, logo, accent, size }: { name: string; logo?: string | null; accent: string; size: number }) => <View aria-hidden style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: accent, alignItems: "center", justifyContent: "center", overflow: "hidden" }}>{logo ? <Image source={logo} contentFit="cover" style={{ width: size, height: size }} /> : <Txt size={size * 0.44} w={700} color={inkOn(accent)} style={{ lineHeight: size * 0.7 }}>{[...name.trim()][0] ?? ""}</Txt>}</View>;

export function Qty({ value, label, busy, onChange }: { value: number; label: string; busy?: boolean; onChange(n: number): void }) {
  const { t } = useT(), c = useC(), b = (n: number, name: "minus" | "plus", l: string, off: boolean) => <Pressable accessibilityRole="button" accessibilityLabel={`${l}: ${label}`} accessibilityState={{ disabled: off }} disabled={off} onPress={() => onChange(n)} style={{ width: 44, height: 46, alignItems: "center", justifyContent: "center", opacity: off ? 0.35 : 1 }}><Icon name={name} size={18} /></Pressable>;
  return <View style={{ flexDirection: "row", alignItems: "center", borderWidth: 1.5, borderColor: c.line, borderRadius: 8 }}>{b(value - 1, "minus", t("cart.less"), !!busy || value <= 1)}<Txt w={700} center style={{ minWidth: 24 }}>{value}</Txt>{b(value + 1, "plus", t("cart.moreq"), !!busy || value >= MAX_QTY)}</View>;
}

export function Report({ label, ...what }: { label: string; storeId: string; productId?: string; orderId?: string }) {
  const { me } = useAuth(), path = usePathname(), [open, setOpen] = useState(false);
  return <><LinkTxt onPress={() => (me ? setOpen(true) : router.push({ pathname: "/login", params: { next: path } }))}>{label}</LinkTxt>{open && <ReportForm label={label} what={what} close={() => setOpen(false)} />}</>;
}
function ReportForm({ label, what, close }: { label: string; what: { storeId: string; productId?: string; orderId?: string }; close(): void }) {
  const { t } = useT(), toast = useToast(), [reason, setReason] = useState(what.orderId ? "order_problem" : ""), [details, setDetails] = useState("");
  const go = useAction(async () => { await store.call(E.report, { body: { ...what, reason: reason as (typeof REPORT_REASONS)[number], details } }); toast(t("report.sent")); close(); });
  return <Sheet title={label} close={close}><Txt dim>{t("report.lead")}</Txt><Select label={t("report.reason")} value={reason} onChange={setReason} options={REPORT_REASONS.map((r) => ({ value: r, label: t(`report.r.${r}`) }))} />
    <Field label={t("report.details")} multiline maxLength={1000} value={details} onChangeText={setDetails} /><ErrorNote error={go.error} /><Btn kind="main" title={t("report.send")} busy={go.busy} disabled={!reason || details.trim().length < 10} onPress={() => void go.run()} /></Sheet>;
}

export function AddressForm({ a, close, done }: { a?: Address; close(): void; done(id: string): Promise<void> }) {
  const { t, lang } = useT(), toast = useToast(), [f, set] = useState({ label: a?.label ?? "", recipient: a?.recipient ?? "", phone: a?.phone ?? "", country: a?.country ?? "DZ", region: a?.region ?? "", city: a?.city ?? "", postalCode: a?.postalCode ?? "", line1: a?.line1 ?? "", line2: a?.line2 ?? "" }), [def, setDef] = useState(a?.isDefault ?? false), { place } = usePlace(), [commune, setCommune] = useState(a ? a.commune : place?.commune ?? null), dz = f.country === "DZ";
  const on = (k: keyof typeof f) => ({ value: f[k], onChangeText: (v: string) => set((p) => ({ ...p, [k]: v })) }), nul = (s: string) => s.trim() || null, phone = phoneOf(f.country, f.phone);
  const go = useAction(async () => {
    const body = { ...f, phone, label: nul(f.label), ...(dz ? { commune, city: null, region: null } : { commune: null, city: nul(f.city), region: nul(f.region) }), postalCode: nul(f.postalCode), line2: nul(f.line2), isDefault: def };
    const id = a ? a.id : (await store.call(E.createAddress, { body })).address.id; if (a) await store.call(E.updateAddress, { params: { id }, body });
    toast(t("c.saved")); await done(id); close();
  });
  const list = useOptions(() => countries(lang), lang), ok = f.recipient.trim() && /^\+[1-9]\d{6,14}$/.test(phone) && f.country && (dz ? commune : f.city.trim()) && f.line1.trim();
  return <Sheet title={t(a ? "account.edit_address" : "account.add_address")} close={close}>
    <Field label={t("addr.recipient")} autoComplete="name" maxLength={100} {...on("recipient")} /><Field label={t("addr.phone")} hint={t("addr.phone_hint")} ltr keyboardType="phone-pad" autoComplete="tel" maxLength={24} {...on("phone")} />
    <Select label={t("addr.country")} value={f.country} onChange={(country) => set((p) => ({ ...p, country }))} options={list} />
    {dz ? <CommunePick value={commune} onPick={(p) => setCommune(p?.commune ?? null)} /> : <><Field label={t("addr.city")} maxLength={100} {...on("city")} /><Field label={t("addr.region")} optional maxLength={100} {...on("region")} /></>}<Field label={t("addr.line1")} autoComplete="address-line1" maxLength={200} {...on("line1")} /><Field label={t("addr.line2")} optional maxLength={200} {...on("line2")} />
    <Field label={t("addr.postal")} optional ltr maxLength={20} {...on("postalCode")} /><Field label={t("addr.label")} hint={t("addr.label_hint")} optional maxLength={40} {...on("label")} />
    {!a?.isDefault && <Check label={t("account.make_default")} checked={def} onChange={setDef} />}<ErrorNote error={go.error} /><Btn kind="main" title={t(a ? "c.save" : "account.add_address")} busy={go.busy} disabled={!ok} onPress={() => void go.run()} /></Sheet>;
}

/** حالة الطلب، أو «بانتظار الدفع» */
export const OrderTag = ({ o }: { o: Pick<Order, "status" | "paymentMethod" | "paymentStatus"> }) => { const { t } = useT(); return awaitsPayment(o) ? <Tag>{t("pay.awaiting")}</Tag> : <StatusTag s={o.status} />; };
export const StatusTag = ({ s }: { s: OrderStatus }) => { const { t } = useT(); return <Tag tone={orderTone(s)}>{t(`order.status.${s}`)}</Tag>; };
type Head = Pick<Order, "paymentMethod" | "paymentStatus"> & { id: string; number: string; status: OrderStatus; total: Order["total"]; createdAt: string; items: Order["items"] };
export function OrderRow({ o, name, extra, onPress }: { o: Head; name: string; extra?: string | null; onPress(): void }) {
  const { lang } = useT(), c = useC();
  return <Pressable accessibilityRole="link" onPress={onPress} style={({ pressed }) => ({ borderBottomWidth: 1, borderColor: c.line, paddingVertical: 14, gap: 6, opacity: pressed ? 0.7 : 1 })}>
    <Row><Txt w={700} style={{ flexShrink: 1 }}>{name}</Txt><OrderTag o={o} /></Row><Txt size={14} dim>{join([o.number, extra, dateTime(o.createdAt, lang)], lang)}</Txt>
    <Row style={{ justifyContent: "space-between" }}><Row style={{ gap: 6 }}>{o.items.slice(0, 4).map((i) => <Img key={i.id} url={i.image} size={36} />)}</Row><Txt w={700}>{formatMoney(o.total, lang)}</Txt></Row></Pressable>;
}
export function OrderBody({ o, open, seller }: { /** كما يراه البائع */ seller?: boolean; o: Order; open(i: Order["items"][number]): void }) {
  const { t, lang } = useT(), c = useC(), m = (x: Order["total"]) => formatMoney(x, lang), a = o.address;
  return <><View>{o.items.map((i) => <Line key={i.id} style={{ flexDirection: "row" }}><Img url={i.image} size={56} /><View style={{ flex: 1 }}><LinkTxt style={{ minHeight: 28 }} onPress={() => open(i)}>{pick(i.title, lang)}</LinkTxt><Txt size={14} dim>{join([options(i.options), t("cart.qty_n", { n: i.qty })], lang)}</Txt><Txt w={700}>{m({ ...i.price, amount: i.price.amount * i.qty })}</Txt></View></Line>)}</View>
    <View style={{ gap: 6 }}><Sum k={t("cart.subtotal")} v={m(o.subtotal)} />{o.discount?.amount > 0 && <Sum k={`${t("coupon.discount")} \u2066${o.coupon}\u2069`} v={`\u2068-${m(o.discount)}\u2069`} />}<Sum k={days(t, o.shipping) ? `${o.shipping.name} (${days(t, o.shipping)})` : o.shipping.name} v={o.shippingPrice.amount ? m(o.shippingPrice) : t("cart.free")} /><Sum bold k={t("cart.total")} v={m(o.total)} /><Sum k={t("order.payment")} v={payText(t, o)} /></View>
    <View style={{ gap: 4 }}><H size={18}>{t("order.deliver_to")}</H>{a ? <><Txt w={700}>{a.recipient}</Txt><Txt>{join([a.line1, a.line2], lang)}</Txt><Txt>{join([a.city, a.region, a.postalCode, countryName(a.country, lang)], lang)}</Txt><LinkTxt onPress={() => void Linking.openURL(`tel:${a.phone}`)}>{`\u2066${a.phone}\u2069`}</LinkTxt></> : <Txt dim>{t("order.erased")}</Txt>}
      {o.guest && seller && <Note>{t("guest.no_chat")}</Note>}{o.note && <Note>{o.note}</Note>}{o.tracking && <><Txt>{t("order.tracking")}: {join([o.tracking.carrier, o.tracking.number], lang)}</Txt>{o.tracking.url && <LinkTxt onPress={() => void Linking.openURL(o.tracking!.url!)}>{t("so.track_url")}</LinkTxt>}</>}</View>
    <View><H size={18}>{t("order.history")}</H>{o.events.map((e, i) => <View key={e.id} style={{ flexDirection: "row", gap: 12 }}><View style={{ alignItems: "center", width: 14 }}><View style={{ width: 12, height: 12, borderRadius: 6, marginTop: 8, backgroundColor: e.type === "cancelled" || e.type === "returned" ? c.bad : c.main }} />{i < o.events.length - 1 && <View style={{ flex: 1, width: 2, backgroundColor: c.line }} />}</View><View style={{ flex: 1, paddingBottom: 12 }}><Txt w={700}>{eventText(t, e)}</Txt><Txt size={14} dim>{dateTime(e.createdAt, lang)}</Txt>{e.note && <Txt>{e.note}</Txt>}</View></View>)}</View></>;
}
/** الشراء والبيع والبلاغات تحتاج بريداً أو هاتفاً مؤكداً */
export function Unverified() { const { t } = useT(), { me } = useAuth(); return me && !me.emailVerified && !me.phoneVerified ? <Note><Txt>{t("err.contact_not_verified")}</Txt><LinkTxt onPress={() => router.push("/verify")}>{t("auth.verify")}</LinkTxt></Note> : null; }
