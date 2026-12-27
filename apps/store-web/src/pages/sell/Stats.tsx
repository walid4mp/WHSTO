import { useState } from "react";
import { Link } from "react-router-dom";
import { endpoints as E, formatMoney, type StoreStats } from "@whsto/store-api";
import { dateOnly, pick, STATS_DAYS } from "@whsto/store-shared";
import { store } from "../../lib/api";
import { useT } from "../../lib/i18n";
import { useLoad } from "../../lib/util";
import { Load } from "../../ui";
import type { Panel } from "./Manage";

export default function Stats({ s }: Panel) {
  const { t, lang } = useT(), [days, setDays] = useState<(typeof STATS_DAYS)[number]>(30), l = useLoad(`st${s.id}${days}`, () => store.call(E.storeStats, { params: { storeId: s.id }, query: { days } }));
  return <><div className="bar"><p className="dim">{t("stats.note")}</p><div className="seg" role="group" aria-label={t("stats.range")}>{STATS_DAYS.map((d) => <button key={d} type="button" aria-pressed={days === d} onClick={() => setDays(d)}>{t(`stats.d${d}`)}</button>)}</div></div>
    <Load of={l}>{(d) => { const money = (amount: number) => formatMoney({ amount, currency: d.currency }, lang), n = (v: number) => String(v); return <>
      <dl className="figures">{([["sales", money], ["orders", n], ["units", n], ["cancelled", n]] as const).map(([k, f]) => <div key={k}><dt>{t(`stats.${k}`)}</dt><dd><b>{f(d.now[k])}</b><small>{t("stats.before", { v: f(d.before[k]) })}</small></dd></div>)}</dl>
      {d.now.orders ? <><Daily d={d} money={money} /><h2>{t("stats.top")}</h2><ul className="lines">{d.top.map((p) => <li key={p.productId}><div><Link to={`/sell/${s.id}/products/${p.productId}`}>{pick(p.title, lang, s.defaultLocale)}</Link><p className="dim">{t("stats.sold", { n: p.units })}</p></div><b>{money(p.sales)}</b></li>)}</ul></> : <div className="empty"><p>{t("stats.none")}</p></div>}</>; }}</Load></>;
}
/** أعمدة بلون واحد، تفاصيل كل يوم فوقها عند المرور أو اللمس، والأرقام كاملة في جدول */
function Daily({ d, money }: { d: StoreStats; money(n: number): string }) {
  const { t, lang } = useT(), top = Math.max(...d.daily.map((x) => x.sales)), best = d.daily.findLastIndex((x) => x.sales === top), [at, setAt] = useState<number>(), x = d.daily[at ?? best], day = (v: string) => dateOnly(`${v}T12:00:00Z`, lang);
  return <section className="chart"><div className="bar"><h2>{t("stats.daily")}</h2><p aria-hidden="true"><b>{money(x.sales)}</b> <span className="dim">{day(x.day)}</span></p></div>
    <div className="bars" aria-hidden="true" onMouseLeave={() => setAt(undefined)}>{d.daily.map((v, i) => <span key={v.day} className={(at ?? best) === i ? "on" : ""} onMouseEnter={() => setAt(i)} onClick={() => setAt(i)}><i style={{ height: `${v.sales ? Math.max(2, (v.sales / top) * 100) : 0}%` }} /></span>)}</div>
    <div className="ends dim" aria-hidden="true"><span>{day(d.daily[0].day)}</span><span>{day(d.daily.at(-1)!.day)}</span></div>
    <details><summary>{t("stats.table")}</summary><table><thead><tr><th>{t("stats.day")}</th><th>{t("stats.orders")}</th><th>{t("stats.sales")}</th></tr></thead><tbody>{d.daily.filter((v) => v.orders).map((v) => <tr key={v.day}><td>{day(v.day)}</td><td>{v.orders}</td><td>{money(v.sales)}</td></tr>)}</tbody></table></details></section>;
}
