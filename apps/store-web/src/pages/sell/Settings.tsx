import { useState } from "react";
import { can, endpoints as E } from "@whsto/store-api";
import { changed, compact, phoneOf } from "@whsto/store-shared";
import { store, type Image } from "../../lib/api";
import { LANGS, useT, type Lang } from "../../lib/i18n";
import { countries, countryName, currencies, useAction } from "../../lib/util";
import { ImagePick } from "../../ImagePick";
import { Shopfront } from "../../Shopfront";
import { Area, Check, Dialog, ErrorNote, Input, onSubmit, Select, Submit, useToast } from "../../ui";
import { Look } from "./Look";
import type { Panel } from "./Manage";
import { locOf, ShopPlace } from "./ShopPlace";

export default function Settings({ s, set, locked, lang }: Panel) {
  const { t } = useT(), toast = useToast(), [tab, setTab] = useState<Lang>(s.defaultLocale), [closing, setClosing] = useState(false), [uploading, setUploading] = useState(false);
  const pub = { name: s.name, slug: s.slug, country: s.country, currency: s.currency, defaultLocale: s.defaultLocale, description: s.description, theme: s.theme, contactEmail: s.contactEmail, contactPhone: s.contactPhone, marketplaceVisible: s.marketplaceVisible, showOnProfile: s.showOnProfile };
  const [f, setF] = useState(pub), up = (x: Partial<typeof f>) => setF((p) => ({ ...p, ...x }));
  const [logo, setLogo] = useState<Image | null>(), [cover, setCover] = useState<Image | null>();
  const [loc, setLoc] = useState(locOf(s.location)), moved = JSON.stringify(loc) !== JSON.stringify(locOf(s.location));
  const go = useAction(async () => {
    const next = { ...f, name: f.name.trim(), description: compact(f.description), contactEmail: f.contactEmail?.trim() || null, contactPhone: f.contactPhone?.trim() ? phoneOf(f.country, f.contactPhone) : null };
    const body = { ...changed(next, pub), ...(logo !== undefined ? { logoMediaId: logo?.mediaId ?? null } : {}), ...(cover !== undefined ? { coverMediaId: cover?.mediaId ?? null } : {}), ...(moved && f.country === "DZ" ? { location: loc && { ...loc, note: loc.note.trim() || null } } : {}), ...(f.marketplaceVisible && s.marketplaceStatus === "rejected" ? { marketplaceVisible: true } : {}) };
    if (Object.keys(body).length) { const r = (await store.call(E.updateStore, { params: { storeId: s.id }, body })).store; set(r); setLoc(locOf(r.location)); setLogo(undefined); setCover(undefined); }
    toast(t("c.saved"));
  });
  const logoUrl = logo === undefined ? s.logoUrl : logo?.url ?? null, coverUrl = cover === undefined ? s.coverUrl : cover?.url ?? null;
  const pic = (label: string, url: string | null, put: (i: Image | null) => void) => <div className="field"><b>{label}</b><div className="acts"><ImagePick onAdd={put} disabled={locked} onBusy={setUploading} />{url && <button type="button" className="btn" onClick={() => put(null)}>{t("c.remove")}</button>}</div></div>;
  return <div className="split"><form className="form" onSubmit={onSubmit(go.run)}><fieldset className="plain" disabled={locked || go.busy}>
    <Input label={t("sell.name")} value={f.name} minLength={2} maxLength={80} onText={(name) => up({ name })} />
    <Input label={t("sell.slug")} hint={t("sell.slug_hint")} dir="ltr" value={f.slug} minLength={3} maxLength={48} pattern="[a-z0-9]+(-[a-z0-9]+)*" onText={(v) => up({ slug: v.toLowerCase().replace(/\s+/g, "-") })} />
    <Look slug={s.slug} theme={f.theme} onChange={(theme) => up({ theme })} />
    <div className="two">{pic(t("sell.logo"), logoUrl, setLogo)}{pic(t("sell.cover"), coverUrl, setCover)}</div>
    <div className="langs" role="group" aria-label={t("prod.languages")}>{(Object.keys(LANGS) as Lang[]).map((k) => <button type="button" key={k} aria-pressed={tab === k} onClick={() => setTab(k)}>{LANGS[k]}</button>)}</div>
    <Area label={t("sell.description")} optional lang={tab} dir={tab === "ar" ? "rtl" : "ltr"} maxLength={2000} value={f.description[tab] ?? ""} onText={(v) => up({ description: { ...f.description, [tab]: v } })} />
    <div className="two"><Select label={t("sell.country")} value={f.country} onText={(country) => up({ country })}>{countries(lang).map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}</Select>
      <Select label={t("sell.currency")} hint={t("sell.currency_hint")} value={f.currency} onText={(currency) => up({ currency })}>{currencies(lang).map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}</Select></div>
    {f.country === "DZ" && <ShopPlace value={loc} onChange={setLoc} />}
    <Select label={t("sell.locale")} value={f.defaultLocale} onText={(v) => up({ defaultLocale: v as Lang })}>{Object.entries(LANGS).map(([k, n]) => <option key={k} value={k}>{n}</option>)}</Select>
    <div className="two"><Input label={t("sell.contact_email")} hint={t("sell.contact_hint")} optional type="email" dir="ltr" value={f.contactEmail ?? ""} onText={(contactEmail) => up({ contactEmail })} />
      <Input label={t("sell.contact_phone")} hint={t("sell.contact_hint")} optional type="tel" dir="ltr" maxLength={24} value={f.contactPhone ?? ""} onText={(contactPhone) => up({ contactPhone })} /></div>
    <Check label={t("sell.market_toggle")} hint={s.marketplaceVisible && s.marketplaceStatus !== "none" ? t(`sell.market.${s.marketplaceStatus}`) : t("sell.market_hint")} checked={f.marketplaceVisible} onChange={(marketplaceVisible) => up({ marketplaceVisible })} />
    <Check label={t("sell.profile_toggle")} hint={t("sell.profile_hint")} checked={f.showOnProfile} onChange={(showOnProfile) => up({ showOnProfile })} />
    </fieldset><ErrorNote error={go.error} />{!locked && <div className="savebar"><Submit busy={go.busy || uploading}>{t("c.save")}</Submit></div>}
    {!locked && can(s.role, "store.close") && <button type="button" className="btn risk" onClick={() => setClosing(true)}>{t("sell.close")}</button>}
  </form><aside><Shopfront store={{ slug: s.slug, name: f.name, theme: f.theme, logoUrl, coverUrl }} place={countryName(f.country, lang)} /></aside>
  {closing && <CloseStore s={s} set={set} close={() => setClosing(false)} />}</div>;
}
function CloseStore({ s, set, close }: Pick<Panel, "s" | "set"> & { close(): void }) {
  const { t } = useT(), toast = useToast(), [v, setV] = useState("");
  const go = useAction(async () => { set((await store.call(E.setStoreStatus, { params: { storeId: s.id }, body: { status: "closed" } })).store); toast(t("sell.closed")); close(); });
  return <Dialog title={t("sell.close")} onClose={close}><form className="form" onSubmit={onSubmit(go.run)}><p>{t("sell.close_warn", { slug: s.slug })}</p><Input label={t("sell.slug")} dir="ltr" autoComplete="off" value={v} onText={setV} /><ErrorNote error={go.error} /><Submit className="btn risk" busy={go.busy} disabled={v !== s.slug}>{t("sell.close")}</Submit></form></Dialog>;
}
