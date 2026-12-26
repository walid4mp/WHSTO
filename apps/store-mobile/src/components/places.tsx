import { useMemo, useState } from "react";
import { FlatList, Pressable, View } from "react-native";
import { placeLabel, type Place } from "@whsto/store-shared";
import { communeOf, communesOf, findWilayas, placeName, toggleCommune, toggleWilaya, wilayaLabel, wilayas, wilayaState, zoneNames } from "@whsto/store-shared/place";
import { useAction } from "../lib/hooks";
import { useT } from "../lib/i18n";
import { locatePlace, usePlace } from "../lib/place";
import { PAD, useC } from "../lib/theme";
import { Btn, Check, ErrorNote, Icon, IconBtn, Note, SearchBox, Select, Sheet, Txt } from "./ui";

/** ولاية ثم بلدية من القائمة، أو تلقائياً من موقع الهاتف */
export function CommunePick({ value, onPick, locateText }: { value: number | null; onPick(p: Place | null, gps: boolean): void; locateText?: string }) {
  const { t, lang } = useT(), [open, setOpen] = useState<number>(), [found, setFound] = useState<string>(), w = communeOf(value)?.wilaya ?? open;
  const go = useAction(async () => { setFound(undefined); const p = await locatePlace(); setOpen(p.wilaya); onPick(p, true); setFound(placeLabel(p, lang)); });
  const ws = useMemo(() => wilayas().map((x) => ({ value: String(x.code), label: wilayaLabel(x, lang) })), [lang]), cs = useMemo(() => (w ? communesOf(w, lang).map((c) => ({ value: String(c.code), label: placeName(c, lang) })) : []), [w, lang]);
  return <View style={{ gap: 12 }}><Btn icon="target" title={go.busy ? t("place.locating") : locateText ?? t("place.locate")} busy={go.busy} onPress={() => void go.run()} /><ErrorNote error={go.error} />
    <Select label={t("place.wilaya")} value={w ? String(w) : ""} onChange={(v) => { setFound(undefined); setOpen(Number(v)); onPick(null, false); }} options={ws} />
    {!!w && <Select label={t("place.commune")} value={value ? String(value) : ""} onChange={(v) => { setFound(undefined); const c = communeOf(Number(v)); onPick(c ? { commune: c.code, wilaya: c.wilaya, ar: c.ar, fr: c.fr, lat: c.lat, lng: c.lng } : null, false); }} options={cs} />}
    {found && <Note>{t("place.found", { place: found })}</Note>}</View>;
}
export function PlaceSheet({ close, done }: { close(): void; done?(): void }) {
  const { t } = useT(), { place, setPlace } = usePlace(), [p, set] = useState(place);
  return <Sheet title={t("place.title")} close={close}><CommunePick value={p?.commune ?? null} onPick={set} /><Txt size={14} dim>{t("place.privacy")}</Txt>
    <Btn kind="main" title={t("place.save")} disabled={!p} onPress={() => { setPlace(p); done?.(); close(); }} />{place && <Btn title={t("place.forget")} onPress={() => { setPlace(null); close(); }} />}<Txt size={12} dim>{t("place.osm")}</Txt></Sheet>;
}
export function PlaceButton({ color, change }: { color?: string; change?: boolean }) {
  const { t, lang } = useT(), c = useC(), { place } = usePlace(), [open, setOpen] = useState(false), fg = color ?? c.main;
  return <><Pressable accessibilityRole="button" accessibilityLabel={place ? `${t("place.change")}: ${placeLabel(place, lang)}` : t("place.set")} onPress={() => setOpen(true)} style={{ flexDirection: "row", alignItems: "center", gap: 4, minHeight: 44, alignSelf: "flex-start" }}><Icon name="pin" size={20} color={fg} /><Txt w={500} color={fg} numberOfLines={1}>{place && change ? t("place.change") : place ? placeLabel(place, lang) : t("place.set")}</Txt></Pressable>{open && <PlaceSheet close={() => setOpen(false)} />}</>;
}

/** أين يبيع التاجر: ولايات كاملة أو بلديات منها */
export function ZonePick({ value, onChange }: { value: number[]; onChange(z: number[]): void }) {
  const { t, lang } = useT(), [open, setOpen] = useState(false), names = useMemo(() => zoneNames(value, lang), [value, lang]);
  return <View style={{ gap: 8 }}><Txt size={14} dim>{t("ship.area_hint")}</Txt>{!!names.length && <Txt>{t("ship.picked", { list: names.join(lang === "ar" ? "، " : ", ") })}</Txt>}<Btn icon="pin" title={t("ship.area.some")} onPress={() => setOpen(true)} />{open && <ZoneSheet value={value} onChange={onChange} close={() => setOpen(false)} />}</View>;
}
function ZoneSheet({ value, onChange, close }: { value: number[]; onChange(z: number[]): void; close(): void }) {
  const { t, lang } = useT(), c = useC(), [q, setQ] = useState(""), [open, setOpen] = useState<number>();
  return <Sheet title={t("ship.area")} close={close} list><View style={{ paddingHorizontal: PAD, paddingBottom: 8 }}><SearchBox label={t("ship.area_find")} value={q} onChange={setQ} onGo={() => {}} /></View>
    <FlatList data={findWilayas(q)} extraData={[value, open]} keyExtractor={(w) => String(w.code)} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: PAD }} ListFooterComponent={<Btn kind="main" title={t("c.close")} onPress={close} style={{ marginVertical: 14 }} />} renderItem={({ item: w }) => {
      const state = wilayaState(value, w), on = open === w.code, name = placeName(w, lang);
      return <View style={{ borderBottomWidth: 1, borderColor: c.line }}><View style={{ flexDirection: "row", alignItems: "center" }}><View style={{ flex: 1 }}><Check label={wilayaLabel(w, lang)} hint={state === "some" ? zoneNames(value.filter((z) => w.communes.some((x) => x.code === z)), lang)[0] : undefined} checked={state === "all"} onChange={() => onChange(toggleWilaya(value, w))} /></View><IconBtn name={on ? "minus" : "down"} label={t("ship.area_open", { name })} onPress={() => setOpen(on ? undefined : w.code)} /></View>
        {on && <View style={{ paddingStart: 32, paddingBottom: 8 }}>{communesOf(w.code, lang).map((x) => <Check key={x.code} label={placeName(x, lang)} checked={state === "all" || value.includes(x.code)} onChange={() => onChange(toggleCommune(value, x.code))} />)}</View>}</View>; }} /></Sheet>;
}
