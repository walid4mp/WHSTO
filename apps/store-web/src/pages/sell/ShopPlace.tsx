import type { StoreLocation } from "@whsto/store-api";
import { mapLink } from "@whsto/store-shared";
import { useT } from "../../lib/i18n";
import { CommunePick } from "../../Places";
import { Input } from "../../ui";

export type Loc = { commune: number | null; lat: number | null; lng: number | null; note: string };
export const locOf = (l: StoreLocation | null): Loc | null => (l ? { commune: l.commune, lat: l.exact ? l.lat : null, lng: l.exact ? l.lng : null, note: l.note ?? "" } : null);
/** موقع المحل: دقيق من جهاز البائع وهو فيه، أو مركز بلديته */
export function ShopPlace({ value: v, onChange }: { value: Loc | null; onChange(l: Loc | null): void }) {
  const { t } = useT(), exact = v?.lat != null && v.lng != null;
  return <fieldset className="plain shopplace"><legend><b>{t("sell.place")}</b></legend><p className="dim">{t("sell.place_hint")}</p>
    <CommunePick optional value={v?.commune ?? null} locateText={t("sell.place_here")} onPick={(p, gps) => onChange(p && { commune: p.commune, lat: gps ? p.lat : null, lng: gps ? p.lng : null, note: v?.note ?? "" })} />
    {v && <><p className={exact ? "yes" : "dim"}>{t(exact ? "sell.place_exact" : "sell.place_center")} {exact && <a href={mapLink({ lat: v.lat!, lng: v.lng! })} target="_blank" rel="noopener noreferrer">{t("sell.place_check")}</a>}</p>
      <Input label={t("sell.place_note")} hint={t("sell.place_note_hint")} optional maxLength={200} value={v.note} onText={(note) => onChange({ ...v, note })} />
      <button type="button" className="btn" onClick={() => onChange(null)}>{t("sell.place_remove")}</button></>}
  </fieldset>;
}
