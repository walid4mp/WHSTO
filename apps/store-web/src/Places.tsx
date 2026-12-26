import { useState } from "react";
import { placeLabel, type Place } from "@whsto/store-shared";
import { useT } from "./lib/i18n";
import { locatePlace, useDz, usePlace } from "./lib/place";
import { useAction } from "./lib/util";
import { Dialog, ErrorNote, Icon, onSubmit, Select, Submit } from "./ui";

/** ولاية ثم بلدية من القائمة، أو تلقائياً من موقع الجهاز. onPick يصله المكان الدقيق عند التحديد التلقائي */
export function CommunePick({ value, onPick, optional, locateText }: { value: number | null; onPick(p: Place | null, gps: boolean): void; optional?: boolean; locateText?: string }) {
  const { t, lang } = useT(), dz = useDz(), [open, setOpen] = useState<number>(), [found, setFound] = useState<string>();
  const w = dz?.communeOf(value)?.wilaya ?? open;
  const go = useAction(async () => { setFound(undefined); const p = await locatePlace(); setOpen(p.wilaya); onPick(p, true); setFound(placeLabel(p, lang)); });
  if (!dz) return <div className="loading" role="status"><span className="sr">{t("c.loading")}</span></div>;
  return <div className="form where">
    <button type="button" className="btn" disabled={go.busy} aria-busy={go.busy} onClick={() => void go.run()}><Icon name="target" />{go.busy ? t("place.locating") : locateText ?? t("place.locate")}</button>
    <ErrorNote error={go.error} />
    <div className="two">
      <Select label={t("place.wilaya")} optional={optional} value={w ?? ""} onText={(v) => { setFound(undefined); setOpen(v ? Number(v) : undefined); onPick(null, false); }}><option value="">{t("place.pick_wilaya")}</option>{dz.wilayas().map((x) => <option key={x.code} value={x.code}>{dz.wilayaLabel(x, lang)}</option>)}</Select>
      <Select label={t("place.commune")} optional={optional} disabled={!w} value={value ?? ""} onText={(v) => { setFound(undefined); const c = dz.communeOf(Number(v)); onPick(c ? { commune: c.code, wilaya: c.wilaya, ar: c.ar, fr: c.fr, lat: c.lat, lng: c.lng } : null, false); }}><option value="">{t("place.pick_commune")}</option>{w && dz.communesOf(w, lang).map((c) => <option key={c.code} value={c.code}>{dz.placeName(c, lang)}</option>)}</Select>
    </div>
    {found && <p className="note" role="status">{t("place.found", { place: found })}</p>}
  </div>;
}
export function PlaceDialog({ close, done }: { close(): void; done?(): void }) {
  const { t } = useT(), { place, setPlace } = usePlace(), [p, set] = useState(place);
  return <Dialog title={t("place.title")} onClose={close}><form className="form" onSubmit={onSubmit(() => { if (p) { setPlace(p); done?.(); close(); } })}>
    <CommunePick value={p?.commune ?? null} onPick={set} /><p className="dim">{t("place.privacy")}</p>
    <div className="acts"><Submit busy={false} disabled={!p}>{t("place.save")}</Submit>{place && <button type="button" className="btn" onClick={() => { setPlace(null); close(); }}>{t("place.forget")}</button>}</div>
    <small>{t("place.osm")}</small></form></Dialog>;
}
/** زر يعرض مكان الزبون ويفتح اختياره */
export function PlaceButton({ className = "btn", change }: { className?: string; /** الاسم معروض قبله */ change?: boolean }) {
  const { t, lang } = useT(), { place } = usePlace(), [open, setOpen] = useState(false);
  return <><button type="button" className={className} onClick={() => setOpen(true)} aria-label={place ? `${t("place.change")}: ${placeLabel(place, lang)}` : undefined}><Icon name="pin" /><span>{place && change ? t("place.change") : place ? placeLabel(place, lang) : t("place.set")}</span></button>{open && <PlaceDialog close={() => setOpen(false)} />}</>;
}
