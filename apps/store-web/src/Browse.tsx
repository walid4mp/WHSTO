import { useState } from "react";
import { Link } from "react-router-dom";
import type { PublicCategory } from "@whsto/store-api";
import { BROWSE, categoryIcon, filterCount, pick, rangeBad, SORT_KEYS, type Browse } from "@whsto/store-shared";
import { useT } from "./lib/i18n";
import { usePlace } from "./lib/place";
import { PlaceDialog } from "./Places";
import { Check, Dialog, ErrorNote, Icon, Input, onSubmit, Submit } from "./ui";

/** شرائح الترتيب وزر التصفية */
export function BrowseBar({ value: b, onChange, currency, market }: { value: Browse; onChange(b: Browse): void; currency: string; /** في السوق: الأقرب متاح، والسعر بعملة واحدة */ market?: boolean }) {
  const { t } = useT(), { place } = usePlace(), [open, setOpen] = useState(false), [asking, setAsking] = useState(false), n = filterCount(b);
  return <div className="cats browse" role="group" aria-label={t("sort.label")}><button className={n ? "on" : ""} onClick={() => setOpen(true)}><Icon name="filter" />{n ? t("filter.on", { n }) : t("filter.title")}</button>
    {SORT_KEYS.filter((k) => market || k !== "near").map((k) => <button key={k} aria-pressed={b.sort === k} onClick={() => (k === "near" && !place ? setAsking(true) : onChange({ ...b, sort: k }))}>{t(`sort.${k}`)}</button>)}
    {open && <Filters b={b} currency={currency} market={market} close={() => setOpen(false)} done={(x) => { setOpen(false); onChange(x); }} />}{asking && <PlaceDialog close={() => setAsking(false)} done={() => onChange({ ...b, sort: "near" })} />}</div>;
}
function Filters({ b, currency, market, close, done }: { b: Browse; currency: string; market?: boolean; close(): void; done(b: Browse): void }) {
  const { t } = useT(), [f, set] = useState(b), bad = rangeBad(f), num = (k: "min" | "max") => <Input label={t(`filter.${k}`, { currency })} required={false} dir="ltr" inputMode="decimal" maxLength={12} value={f[k]} onText={(v) => set({ ...f, [k]: v })} />;
  return <Dialog title={t("filter.title")} onClose={close}><form className="form" onSubmit={onSubmit(() => done(f))}><div className="two keep">{num("min")}{num("max")}</div>{market && <small>{t("filter.currency", { currency })}</small>}{bad && <ErrorNote error="price_range" />}
    {(["sale", "stock", "stars"] as const).map((k) => <Check key={k} label={t(`filter.${k}`)} checked={f[k]} onChange={(v) => set({ ...f, [k]: v })} />)}
    <div className="acts"><Submit busy={false} disabled={bad}>{t("filter.apply")}</Submit><button type="button" className="btn" onClick={() => done({ ...BROWSE, sort: b.sort })}>{t("filter.clear")}</button></div></form></Dialog>;
}
/** دوائر التصنيفات: صورة أحدث منتج في التصنيف، وإلا رسمه. المعبأة أولاً */
export function CategoryDots({ items, current }: { items: PublicCategory[]; current?: string }) {
  const { t, lang } = useT(), list = items.filter((x) => !x.parentId).sort((x, y) => Number(y.count > 0) - Number(x.count > 0));
  return <nav className="dots" aria-label={t("nav.cats")}>{list.map((x) => <Link key={x.id} to={`/?category=${x.id}`} aria-current={x.id === current ? "true" : undefined}><span>{x.image ? <img src={x.image} alt="" loading="lazy" /> : <Icon path={categoryIcon(x.slug)} />}</span>{pick(x.name, lang)}</Link>)}</nav>;
}
