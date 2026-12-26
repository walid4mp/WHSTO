import { useState } from "react";
import { useDz } from "../../lib/place";
import { useT } from "../../lib/i18n";
import { Icon } from "../../ui";
import type { Wilaya } from "@whsto/store-api/dz";

/** اختيار ولايات كاملة أو بلديات منها */
export function Zones({ value, onChange }: { value: number[]; onChange(z: number[]): void }) {
  const { t, lang } = useT(), dz = useDz(), [q, setQ] = useState(""), [open, setOpen] = useState<number>();
  if (!dz) return <div className="loading" role="status"><span className="sr">{t("c.loading")}</span></div>;
  const names = dz.zoneNames(value, lang), found = dz.findWilayas(q);
  return <div className="zones"><p className="dim">{t("ship.area_hint")}</p>
    <input type="search" aria-label={t("ship.area_find")} placeholder={t("ship.area_find")} value={q} onChange={(e) => setQ(e.target.value)} />
    <ul>{found.map((w) => { const on = open === w.code, state = dz.wilayaState(value, w), name = dz.placeName(w, lang);
      return <li key={w.code}><div><label><Tri state={state} onChange={() => onChange(dz.toggleWilaya(value, w))} />{dz.wilayaLabel(w, lang)}</label><button type="button" className="icon" aria-expanded={on} aria-label={t("ship.area_open", { name })} onClick={() => setOpen(on ? undefined : w.code)}><Icon name="down" /></button></div>
        {on && <Communes w={w} value={value} onChange={onChange} dz={dz} lang={lang} />}</li>; })}{!found.length && <li className="dim">{t("market.no_results")}</li>}</ul>
    {!!names.length && <p role="status">{t("ship.picked", { list: names.join(lang === "ar" ? "، " : ", ") })}</p>}</div>;
}
const Communes = ({ w, value, onChange, dz, lang }: { w: Wilaya; value: number[]; onChange(z: number[]): void; dz: NonNullable<ReturnType<typeof useDz>>; lang: string }) => {
  const all = value.includes(w.code);
  return <ul className="communes">{dz.communesOf(w.code, lang).map((c) => <li key={c.code}><label><input type="checkbox" checked={all || value.includes(c.code)} onChange={() => onChange(dz.toggleCommune(value, c.code))} />{dz.placeName(c, lang)}</label></li>)}</ul>;
};
const Tri = ({ state, onChange }: { state: "all" | "some" | "none"; onChange(): void }) =>
  <input type="checkbox" ref={(e) => { if (e) e.indeterminate = state === "some"; }} checked={state === "all"} onChange={onChange} />;
