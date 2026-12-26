import * as ImagePicker from "expo-image-picker";
import { useState } from "react";
import { Linking, View } from "react-native";
import { endpoints as E, type MerchantStore } from "@whsto/store-api";
import { compact, LANGS, mapLink, type Lang } from "@whsto/store-shared";
import { store, uploadImage } from "../lib/api";
import { useAction } from "../lib/hooks";
import { countryName, useT } from "../lib/i18n";
import { useC } from "../lib/theme";
import { CommunePick } from "./places";
import { Shopfront } from "./Shopfront";
import { Btn, ErrorNote, Field, H, LinkTxt, Row, Txt, useToast } from "./ui";

type Img = { mediaId: string; url: string } | null;
type Loc = { commune: number | null; lat: number | null; lng: number | null; note: string } | null;
const locOf = (l: MerchantStore["location"]): Loc => (l ? { commune: l.commune, lat: l.exact ? l.lat : null, lng: l.exact ? l.lng : null, note: l.note ?? "" } : null);
/** ملف المتجر: الصورة والغلاف والنبذة وموقع المحل. بقية الإعدادات في الموقع */
export function StoreProfile({ s, set, locked }: { s: MerchantStore; set(s: MerchantStore): void; locked: boolean }) {
  const { t, lang } = useT(), c = useC(), toast = useToast(), [logo, setLogo] = useState<Img>(), [cover, setCover] = useState<Img>(), [bio, setBio] = useState(s.description), [loc, setLoc] = useState<Loc>(locOf(s.location)), [tab, setTab] = useState<Lang>(s.defaultLocale);
  const up = useAction(async (put: (i: Img) => void, square: boolean) => { const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], quality: 0.85, allowsEditing: true, aspect: square ? [1, 1] : [21, 9] }); if (!r.canceled) put(await uploadImage(r.assets[0])); });
  const go = useAction(async () => {
    const r = await store.call(E.updateStore, { params: { storeId: s.id }, body: { description: compact(bio), ...(logo !== undefined ? { logoMediaId: logo?.mediaId ?? null } : {}), ...(cover !== undefined ? { coverMediaId: cover?.mediaId ?? null } : {}), ...(JSON.stringify(loc) !== JSON.stringify(locOf(s.location)) ? { location: loc && { ...loc, note: loc.note.trim() || null } } : {}) } });
    set(r.store); setLogo(undefined); setCover(undefined); setLoc(locOf(r.store.location)); toast(t("c.saved"));
  });
  const logoUrl = logo === undefined ? s.logoUrl : logo?.url ?? null, coverUrl = cover === undefined ? s.coverUrl : cover?.url ?? null, exact = loc?.lat != null && loc.lng != null;
  const pic = (label: string, url: string | null, put: (i: Img) => void, square: boolean) => <View style={{ gap: 6 }}><Txt w={500}>{label}</Txt><Row><Btn icon="image" title={t(up.busy ? "sell.uploading" : "sell.upload")} disabled={up.busy || locked} onPress={() => void up.run(put, square)} />{url && <Btn title={t("c.remove")} disabled={locked} onPress={() => put(null)} />}</Row></View>;
  return <View style={{ gap: 18 }}><View style={{ backgroundColor: c.street, padding: 20, alignItems: "center" }}><Shopfront width={220} store={{ slug: s.slug, name: s.name, theme: s.theme, logoUrl, coverUrl }} place={countryName(s.country, lang)} /></View>
    {pic(t("sell.logo"), logoUrl, setLogo, true)}{pic(t("sell.cover"), coverUrl, setCover, false)}<ErrorNote error={up.error} />
    <View style={{ gap: 6 }}><Row style={{ gap: 20 }}>{(Object.keys(LANGS) as Lang[]).map((k) => <LinkTxt key={k} onPress={() => setTab(k)}>{tab === k ? `${LANGS[k]} ✓` : LANGS[k]}</LinkTxt>)}</Row><Field label={t("sell.description")} optional multiline ltr={tab !== "ar"} maxLength={2000} value={bio[tab] ?? ""} onChangeText={(v) => setBio((p) => ({ ...p, [tab]: v }))} /></View>
    {s.country === "DZ" && <View style={{ gap: 10 }}><H size={18}>{t("sell.place")}</H><Txt size={14} dim>{t("sell.place_hint")}</Txt><CommunePick value={loc?.commune ?? null} locateText={t("sell.place_here")} onPick={(p, gps) => setLoc((x) => p && { commune: p.commune, lat: gps ? p.lat : null, lng: gps ? p.lng : null, note: x?.note ?? "" })} />
      {loc && <><Txt color={exact ? c.good : c.dim}>{t(exact ? "sell.place_exact" : "sell.place_center")}</Txt>{exact && <LinkTxt onPress={() => void Linking.openURL(mapLink({ lat: loc.lat!, lng: loc.lng! }))}>{t("sell.place_check")}</LinkTxt>}<Field label={t("sell.place_note")} hint={t("sell.place_note_hint")} optional maxLength={200} value={loc.note} onChangeText={(note) => setLoc({ ...loc, note })} /><Btn title={t("sell.place_remove")} onPress={() => setLoc(null)} /></>}</View>}
    <ErrorNote error={go.error} />{!locked && <Btn kind="main" title={t("c.save")} busy={go.busy} disabled={up.busy} onPress={() => void go.run()} />}</View>;
}
