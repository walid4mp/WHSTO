import { useState } from "react";
import { View } from "react-native";
import { endpoints as E, type MerchantReview, type Result, type Review, type ShopperOrder } from "@whsto/store-api";
import { pick } from "@whsto/store-shared";
import { store } from "../lib/api";
import { confirm } from "../lib/confirm";
import { useAction, useLoad, usePages } from "../lib/hooks";
import { useT } from "../lib/i18n";
import { useC } from "../lib/theme";
import { Btn, Card, Empty, ErrorNote, Field, H, Icon, Img, Line, LinkTxt, Load, More, RatePick, Row, Select, Sheet, Stars, Tag, Txt, useToast } from "./ui";

type Summary = Result<typeof E.productReviews>["summary"];
const day = (iso: string, lang: string) => new Intl.DateTimeFormat(lang === "ar" ? "ar-MA" : lang, { dateStyle: "medium" }).format(new Date(iso));
/** المتوسط وتوزيع الدرجات */
function Totals({ s }: { s: Summary }) {
  const { t } = useT(), c = useC();
  return s.average === null ? null : <View style={{ flexDirection: "row", gap: 18, alignItems: "center" }}><View style={{ alignItems: "center", gap: 2 }}><Txt size={38} w={700} style={{ lineHeight: 48 }}>{s.average}</Txt><Stars value={s.average} size={15} /><Txt size={13} dim>{t("review.n", { n: s.count })}</Txt></View>
    <View style={{ flex: 1, gap: 4 }}>{[5, 4, 3, 2, 1].map((n) => <View key={n} accessible accessibilityLabel={`${t("review.star", { n })}: ${s.stars[n - 1]}`} style={{ flexDirection: "row", alignItems: "center", gap: 8 }}><Txt size={12} dim style={{ width: 10, lineHeight: 16 }}>{n}</Txt><View style={{ flex: 1, height: 7, borderRadius: 4, backgroundColor: c.street, overflow: "hidden" }}><View style={{ width: `${(s.stars[n - 1] / s.count) * 100}%`, height: 7, borderRadius: 4, backgroundColor: c.gold }} /></View></View>)}</View></View>;
}
function One({ r }: { r: Review }) {
  const { t, lang } = useT(), c = useC();
  return <Line style={{ gap: 4 }}><Row style={{ justifyContent: "space-between" }}><Txt w={700} size={15}>{r.author}</Txt><Txt size={13} dim>{day(r.createdAt, lang)}</Txt></Row><Row style={{ gap: 8 }}><Stars value={r.rating} size={14} /><Txt size={13} color={c.good}>{t("review.verified")}</Txt></Row>{!!r.body && <Txt size={15}>{r.body}</Txt>}
    {!!r.reply && <View style={{ backgroundColor: c.soft, borderRadius: 8, padding: 10, marginTop: 4 }}><Txt size={13} w={700}>{t("review.reply")}</Txt><Txt size={14}>{r.reply}</Txt></View>}</Line>;
}
/** آراء منتج أو متجر: أول ثلاثة، والبقية في ورقة */
export function Reviews({ of }: { of: { product: string } | { slug: string } }) {
  const { t } = useT(), [open, setOpen] = useState(false), shop = "slug" in of, id = shop ? of.slug : of.product, title = t(shop ? "review.store_title" : "review.title");
  const read = (cursor?: string, limit = 20) => (shop ? store.call(E.storeReviews, { params: { slug: id }, query: { cursor, limit } }) : store.call(E.productReviews, { params: { id }, query: { cursor, limit } })), l = useLoad(`rv${id}`, () => read(undefined, 3), true);
  return <Card><H size={18}>{title}</H><Load of={l}>{(d) => d.items.length ? <><Totals s={d.summary} /><View>{d.items.map((r) => <One key={r.id} r={r} />)}</View>{d.nextCursor && <Btn title={t("review.all")} onPress={() => setOpen(true)} />}</> : <Txt dim size={15}>{t(shop ? "review.none_store" : "review.none")}</Txt>}</Load>
    {open && <Sheet title={title} close={() => setOpen(false)}><All read={read} /></Sheet>}</Card>;
}
function All({ read }: { read(cursor?: string): Promise<Result<typeof E.productReviews>> }) { const l = usePages<Result<typeof E.productReviews>>("all", read); return <><Load of={l}>{(d) => <><Totals s={d.summary} /><View>{d.items.map((r) => <One key={r.id} r={r} />)}</View></>}</Load><More of={l} /></>; }

/** رأي المشتري في كل منتج وصله، وفي المتجر */
export function RateOrder({ o, reload }: { o: ShopperOrder; reload(): Promise<void> }) {
  const { t, lang } = useT(), [ask, setAsk] = useState<{ productId: string | null; name: string; rating: number }>();
  const seen = o.items.filter((i, n) => i.productId && o.items.findIndex((x) => x.productId === i.productId) === n), rows = [...seen.map((i) => ({ productId: i.productId as string | null, name: pick(i.title, lang), image: i.image })), { productId: null, name: t("review.rate_store", { store: o.store.name }), image: undefined }];
  return <Card><H size={18}>{t("review.ask")}</H>{rows.map((x) => { const mine = o.reviews.find((r) => r.productId === x.productId); return <View key={x.productId ?? "store"} style={{ flexDirection: "row", gap: 12, alignItems: "center" }}>{x.productId ? <Img url={x.image} size={48} /> : <View style={{ width: 48, alignItems: "center" }}><Icon name="shop" size={28} /></View>}<View style={{ flex: 1 }}><Txt size={15} numberOfLines={1}>{x.name}</Txt><RatePick size={26} value={mine?.rating ?? 0} onChange={(rating) => setAsk({ productId: x.productId, name: x.name, rating })} />{mine?.body && <Txt size={14} dim numberOfLines={2}>{mine.body}</Txt>}{mine?.reply && <Txt size={14}>{t("review.reply")}: {mine.reply}</Txt>}</View></View>; })}
    {ask && <RateForm o={o} ask={ask} close={() => setAsk(undefined)} done={reload} />}</Card>;
}
function RateForm({ o, ask, close, done }: { o: ShopperOrder; ask: { productId: string | null; name: string; rating: number }; close(): void; done(): Promise<void> }) {
  const { t } = useT(), toast = useToast(), old = o.reviews.find((r) => r.productId === ask.productId), [rating, setRating] = useState(ask.rating), [body, setBody] = useState(old?.body ?? "");
  const go = useAction(async () => { await store.call(E.saveReview, { body: { orderId: o.id, productId: ask.productId, rating, body: body.trim() || undefined } }); toast(t("review.sent")); await done(); close(); });
  const del = useAction(async () => { if (!await confirm(t("review.delete_ask"), t("c.delete"), t("c.cancel"))) return; await store.call(E.deleteReview, { params: { id: old!.id } }); toast(t("review.deleted")); await done(); close(); });
  return <Sheet title={t(old ? "review.edit" : "review.rate")} close={close}><Txt w={500}>{ask.name}</Txt><View style={{ alignItems: "center" }}><RatePick value={rating} onChange={setRating} size={40} /></View><Field label={t("review.write")} hint={t("review.write_hint")} optional multiline maxLength={1000} value={body} onChangeText={setBody} /><ErrorNote error={go.error ?? del.error} />
    <Btn kind="main" title={t("review.send")} busy={go.busy} onPress={() => void go.run()} />{old && <Btn kind="risk" title={t("review.delete")} busy={del.busy} onPress={() => void del.run()} />}</Sheet>;
}

/** تقييمات متجري، والرد عليها */
export function SellerReviews({ storeId, write }: { storeId: string; write: boolean }) {
  const { t, lang } = useT(), c = useC(), [stars, setStars] = useState(""), [ask, setAsk] = useState<MerchantReview>();
  const l = usePages<Result<typeof E.merchantReviews>>(`mr${stars}`, (cursor) => store.call(E.merchantReviews, { params: { storeId }, query: { cursor, stars: stars ? Number(stars) : undefined } }), true);
  return <><Load of={l}>{(d) => <><Totals s={d.summary} />{(d.summary.count > 0 || !!stars) && <Row><Select compact label={t("sr.any")} value={stars} onChange={setStars} empty={t("sr.any")} options={[5, 4, 3, 2, 1].map((n) => ({ value: String(n), label: t("review.star", { n }) }))} /></Row>}
    {d.items.length ? <View>{d.items.map((r) => <View key={r.id}><Txt size={13} color={c.main} w={500} style={{ paddingTop: 10 }}>{r.product ? pick(r.product.title, lang) : t("sr.store")}</Txt>{r.hidden && <Tag tone="bad">{t("sr.hidden")}</Tag>}<One r={r} />{write && <LinkTxt onPress={() => setAsk(r)}>{t(r.reply ? "sr.edit_reply" : "sr.reply")}</LinkTxt>}</View>)}</View> : <Empty text={t(stars ? "market.no_results" : "sr.empty")} />}</>}</Load><More of={l} />
    {ask && <ReplyForm r={ask} storeId={storeId} close={() => setAsk(undefined)} done={l.reload} />}</>;
}
function ReplyForm({ r, storeId, close, done }: { r: MerchantReview; storeId: string; close(): void; done(): Promise<void> }) {
  const { t } = useT(), toast = useToast(), [v, set] = useState(r.reply ?? ""), go = useAction(async (reply: string | null) => { await store.call(E.replyReview, { params: { storeId, reviewId: r.id }, body: { reply } }); toast(t(reply ? "sr.replied" : "sr.reply_deleted")); await done(); close(); });
  return <Sheet title={t("sr.reply")} close={close}><Row><Txt w={700}>{r.author}</Txt><Stars value={r.rating} /></Row>{!!r.body && <Txt>{r.body}</Txt>}<Field label={t("sr.reply_label")} hint={t("sr.reply_hint")} multiline maxLength={1000} value={v} onChangeText={set} /><ErrorNote error={go.error} /><Btn kind="main" title={t("sr.reply")} busy={go.busy} disabled={!v.trim()} onPress={() => void go.run(v.trim())} />{r.reply && <Btn kind="risk" title={t("c.delete")} busy={go.busy} onPress={() => void go.run(null)} />}</Sheet>;
}
