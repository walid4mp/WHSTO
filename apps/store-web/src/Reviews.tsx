import { useState } from "react";
import { endpoints as E, type MerchantReview, type Result, type Review, type ShopperOrder } from "@whsto/store-api";
import { pick, STAR } from "@whsto/store-shared";
import { store } from "./lib/api";
import { useT } from "./lib/i18n";
import { useAction, usePages } from "./lib/util";
import { Area, Dialog, ErrorNote, Icon, Load, More, onSubmit, Submit, useToast } from "./ui";

type Page = Result<typeof E.productReviews>;
const day = (iso: string, lang: string) => new Intl.DateTimeFormat(lang === "ar" ? "ar-DZ" : lang, { dateStyle: "medium" }).format(new Date(iso));
const Star = () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d={STAR} /></svg>;
export function Stars({ value }: { value: number }) {
  const { t } = useT(), five = [1, 2, 3, 4, 5].map((n) => <Star key={n} />);
  return <span className="stars" role="img" aria-label={t("review.stars", { n: value })}><span>{five}</span><span className="lit" style={{ width: `${value * 20}%` }}>{five}</span></span>;
}
/** نجمة ورقم. بلا تقييم لا يظهر شيء */
export const Score = ({ value, count }: { value: number | null; count?: number }) => { const { t } = useT(); return value === null ? null : <span className="score"><Star /><span className="sr">{t("review.stars", { n: value })}</span><b aria-hidden="true">{value}</b>{count !== undefined && <span>({count})</span>}</span>; };
export function RatePick({ value, onChange }: { value: number; onChange(n: number): void }) {
  const { t } = useT();
  return <span className="pickstars" role="group" aria-label={t("review.rate")}>{[1, 2, 3, 4, 5].map((n) => <button key={n} type="button" className={n <= value ? "on" : ""} aria-pressed={n === value} aria-label={t("review.star", { n })} onClick={() => onChange(n)}><Star /></button>)}</span>;
}
function Totals({ s }: { s: Page["summary"] }) {
  const { t } = useT();
  return s.average === null ? null : <div className="totals"><p><b>{s.average}</b><Stars value={s.average} /><small>{t("review.n", { n: s.count })}</small></p>
    <ul>{[5, 4, 3, 2, 1].map((n) => <li key={n}><span aria-hidden="true">{n}</span><span className="sr">{t("review.star", { n })}: {s.stars[n - 1]}</span><i><b style={{ width: `${(s.stars[n - 1] / s.count) * 100}%` }} /></i></li>)}</ul></div>;
}
function One({ r }: { r: Review }) {
  const { t, lang } = useT();
  return <><p className="who"><b>{r.author}</b><Stars value={r.rating} /><span className="yes">{t("review.verified")}</span><small>{day(r.createdAt, lang)}</small></p>{r.body && <p className="said">{r.body}</p>}{r.reply && <p className="reply"><b>{t("review.reply")}</b>{r.reply}</p>}</>;
}
/** آراء منتج أو متجر. تبدأ بخمسة */
export function Reviews({ of }: { of: { product: string } | { slug: string } }) {
  const { t } = useT(), shop = "slug" in of, id = shop ? of.slug : of.product;
  const l = usePages<Page["items"][number], Page>(`rv${id}`, (cursor) => { const query = { cursor, limit: cursor ? 20 : 5 }; return shop ? store.call(E.storeReviews, { params: { slug: id }, query }) : store.call(E.productReviews, { params: { id }, query }); });
  return <section className="reviews"><h2>{t(shop ? "review.store_title" : "review.title")}</h2><Load of={l}>{(d) => d.items.length ? <><Totals s={d.summary} /><ul className="lines">{d.items.map((r) => <li key={r.id}><div><One r={r} /></div></li>)}</ul></> : <p className="dim">{t(shop ? "review.none_store" : "review.none")}</p>}</Load><More of={l} /></section>;
}

/** رأي المشتري في كل منتج وصله، وفي المتجر */
export function RateOrder({ o, reload }: { o: ShopperOrder; reload(): Promise<void> }) {
  const { t, lang } = useT(), [ask, setAsk] = useState<{ productId: string | null; name: string; rating: number }>();
  const seen = o.items.filter((i, n) => i.productId && o.items.findIndex((x) => x.productId === i.productId) === n), rows = [...seen.map((i) => ({ productId: i.productId as string | null, name: pick(i.title, lang), image: i.image })), { productId: null, name: t("review.rate_store", { store: o.store.name }), image: null }];
  return <section className="panel"><h2>{t("review.ask")}</h2><ul className="lines rate">{rows.map((x) => { const mine = o.reviews.find((r) => r.productId === x.productId); return <li key={x.productId ?? "store"}><span className="ph">{x.image ? <img src={x.image} alt="" /> : <Icon name={x.productId ? "image" : "shop"} />}</span><div><b>{x.name}</b><RatePick value={mine?.rating ?? 0} onChange={(rating) => setAsk({ productId: x.productId, name: x.name, rating })} />{mine?.body && <p className="dim">{mine.body}</p>}{mine?.reply && <p className="reply"><b>{t("review.reply")}</b>{mine.reply}</p>}</div></li>; })}</ul>
    {ask && <RateForm o={o} ask={ask} close={() => setAsk(undefined)} done={reload} />}</section>;
}
function RateForm({ o, ask, close, done }: { o: ShopperOrder; ask: { productId: string | null; name: string; rating: number }; close(): void; done(): Promise<void> }) {
  const { t } = useT(), toast = useToast(), old = o.reviews.find((r) => r.productId === ask.productId), [rating, setRating] = useState(ask.rating), [body, setBody] = useState(old?.body ?? "");
  const go = useAction(async () => { await store.call(E.saveReview, { body: { orderId: o.id, productId: ask.productId, rating, body: body.trim() || undefined } }); toast(t("review.sent")); await done(); close(); });
  const del = useAction(async () => { if (!confirm(t("review.delete_ask"))) return; await store.call(E.deleteReview, { params: { id: old!.id } }); toast(t("review.deleted")); await done(); close(); });
  return <Dialog title={t(old ? "review.edit" : "review.rate")} onClose={close}><form className="form" onSubmit={onSubmit(go.run)}><b>{ask.name}</b><RatePick value={rating} onChange={setRating} /><Area label={t("review.write")} hint={t("review.write_hint")} optional maxLength={1000} value={body} onText={setBody} /><ErrorNote error={go.error ?? del.error} />
    <div className="acts"><Submit busy={go.busy}>{t("review.send")}</Submit>{old && <button type="button" className="btn risk" disabled={del.busy} onClick={() => void del.run()}>{t("review.delete")}</button>}</div></form></Dialog>;
}

/** تقييمات متجري، والرد عليها */
export function SellerReviews({ storeId, write }: { storeId: string; write: boolean }) {
  const { t, lang } = useT(), [stars, setStars] = useState(""), [ask, setAsk] = useState<MerchantReview>();
  const l = usePages<MerchantReview, Result<typeof E.merchantReviews>>(`mr${storeId}${stars}`, (cursor) => store.call(E.merchantReviews, { params: { storeId }, query: { cursor, stars: stars ? Number(stars) : undefined } }));
  return <section className="reviews"><Load of={l}>{(d) => <><Totals s={d.summary} />{(d.summary.count > 0 || !!stars) && <div className="bar"><select aria-label={t("sr.any")} value={stars} onChange={(e) => setStars(e.target.value)}><option value="">{t("sr.any")}</option>{[5, 4, 3, 2, 1].map((n) => <option key={n} value={n}>{t("review.star", { n })}</option>)}</select></div>}
    {d.items.length ? <ul className="lines">{d.items.map((r) => <li key={r.id}><div><p className="dim">{r.product ? pick(r.product.title, lang) : t("sr.store")}{r.hidden && <span className="tag bad">{t("sr.hidden")}</span>}</p><One r={r} /></div>{write && <button className="btn" onClick={() => setAsk(r)}>{t(r.reply ? "sr.edit_reply" : "sr.reply")}</button>}</li>)}</ul> : <div className="empty"><p>{t(stars ? "market.no_results" : "sr.empty")}</p></div>}</>}</Load><More of={l} />
    {ask && <ReplyForm r={ask} storeId={storeId} close={() => setAsk(undefined)} done={l.reload} />}</section>;
}
function ReplyForm({ r, storeId, close, done }: { r: MerchantReview; storeId: string; close(): void; done(): Promise<void> }) {
  const { t } = useT(), toast = useToast(), [v, set] = useState(r.reply ?? ""), go = useAction(async (reply: string | null) => { await store.call(E.replyReview, { params: { storeId, reviewId: r.id }, body: { reply } }); toast(t(reply ? "sr.replied" : "sr.reply_deleted")); await done(); close(); });
  return <Dialog title={t("sr.reply")} onClose={close}><form className="form" onSubmit={onSubmit(() => go.run(v.trim()))}><p className="who"><b>{r.author}</b><Stars value={r.rating} /></p>{r.body && <p className="said">{r.body}</p>}<Area label={t("sr.reply_label")} hint={t("sr.reply_hint")} required maxLength={1000} value={v} onText={set} /><ErrorNote error={go.error} />
    <div className="acts"><Submit busy={go.busy} disabled={!v.trim()}>{t("sr.reply")}</Submit>{r.reply && <button type="button" className="btn risk" disabled={go.busy} onClick={() => void go.run(null)}>{t("c.delete")}</button>}</div></form></Dialog>;
}
