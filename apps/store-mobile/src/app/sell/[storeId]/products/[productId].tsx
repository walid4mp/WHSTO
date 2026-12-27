import * as ImagePicker from "expo-image-picker";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { ActivityIndicator, Pressable, View } from "react-native";
import { can, endpoints as E, type MerchantProduct, type MerchantStore } from "@whsto/store-api";
import { blankDraft, blankVariant, fromProduct, isGone, LANGS, pick, saveProduct, type Draft, type DraftVariant, type Lang } from "@whsto/store-shared";
import { Appeal, StockSheet } from "../../../../components/sell";
import { PostToWhsto } from "../../../../components/social";
import { Gate, Unverified } from "../../../../components/shop";
import { Btn, Check, Empty, ErrorNote, Field, H, Img, LinkTxt, Load, Note, Row, Screen, Select, Tag, Txt, useToast } from "../../../../components/ui";
import { store, uploadImage } from "../../../../lib/api";
import { useAuth } from "../../../../lib/auth";
import { useAction, useLoad } from "../../../../lib/hooks";
import { useT } from "../../../../lib/i18n";
import { useC } from "../../../../lib/theme";

const MAX_IMAGES = 10;
export default function ProductEditor() { const { t } = useT(), { me } = useAuth(); return me ? <Inner key={me.id} /> : <Screen title={t("prod.edit")}><Gate>{null}</Gate></Screen>; }
function Inner() {
  const { storeId, productId } = useLocalSearchParams<{ storeId: string; productId: string }>(), { t } = useT(), isNew = productId === "new";
  const l = useLoad(productId, async () => { const [a, p] = await Promise.all([store.call(E.merchantStore, { params: { storeId } }), isNew ? null : store.call(E.merchantProduct, { params: { storeId, productId } })]); return { s: a.store, p: p?.product ?? null }; });
  if (!l.data) return <Screen title={t(isNew ? "prod.new" : "prod.edit")}>{isGone(l.error) ? <Empty text={t("err.product_not_found")} /> : <Load of={l}>{() => null}</Load>}</Screen>;
  return <Editor s={l.data.s} initial={l.data.p} />;
}
function Editor({ s, initial }: { s: MerchantStore; initial: MerchantProduct | null }) {
  const { t, lang } = useT(), c = useC(), toast = useToast(), [server, setServer] = useState(initial), [d, set] = useState<Draft>(() => (initial ? fromProduct(initial) : blankDraft())), [tab, setTab] = useState<Lang>(s.defaultLocale), [at, setAt] = useState<string>(), [stockOf, setStockOf] = useState<string>();
  const cats = useLoad("cats", () => store.call(E.categories, {})), locked = s.moderation === "suspended" || s.status === "closed", writable = !locked && can(s.role, "products.write"), canStock = !locked && can(s.role, "inventory.write"), live = server?.status === "active";
  const patch = (x: Partial<Draft>) => set((p) => ({ ...p, ...x })), variant = (key: string, x: Partial<DraftVariant>) => set((p) => ({ ...p, variants: p.variants.map((v) => (v.key === key ? { ...v, ...x } : v)) }));
  const save = useAction(async (status?: "draft" | "active" | "archived") => {
    const cur = await saveProduct(store, { storeId: s.id, currency: s.currency, draft: d, server, status }, { server: (p) => { if (!server) set((x) => ({ ...fromProduct(p), title: x.title })); setServer(p); }, made: variant, at: setAt });
    set(fromProduct(cur)); toast(t(status === "active" ? "prod.published" : status === "archived" ? "prod.archived" : status === "draft" && server ? "prod.hidden" : "c.saved"));
    if (!server) router.back();
  });
  const add = useAction(async (camera: boolean) => {
    if (camera && !(await ImagePicker.requestCameraPermissionsAsync()).granted) { toast(t("photo.denied")); return; }
    const o: ImagePicker.ImagePickerOptions = { mediaTypes: ["images"], quality: 0.85 }, r = camera ? await ImagePicker.launchCameraAsync(o) : await ImagePicker.launchImageLibraryAsync({ ...o, allowsMultipleSelection: true, selectionLimit: MAX_IMAGES - d.images.length, orderedSelection: true });
    for (const a of r.assets ?? []) { const im = await uploadImage(a); set((p) => (p.images.length >= MAX_IMAGES || p.images.some((x) => x.mediaId === im.mediaId) ? p : { ...p, images: [...p.images, im] })); }
  });
  const busy = save.busy || add.busy, stockV = d.variants.find((v) => v.id && v.id === stockOf), rtl = tab === "ar", dir = { style: { textAlign: rtl ? "right" : "left", writingDirection: rtl ? "rtl" : "ltr" } as const };
  return <Screen title={t(server ? "prod.edit" : "prod.new")} foot={writable && <><ErrorNote error={save.error} /><Btn kind="main" title={t(server ? "c.save" : "prod.publish")} busy={save.busy} disabled={add.busy} onPress={() => void save.run(server ? undefined : "active")} />{!server && <Btn title={t("prod.save_draft")} disabled={busy} onPress={() => void save.run("draft")} />}</>}>
    <Unverified />{server && <Row><Tag tone={live ? "good" : "plain"}>{t(`prod.status.${server.status}`)}</Tag>{live && s.status === "active" && server.moderation === "ok" && !locked && <><LinkTxt onPress={() => router.push(`/p/${server.id}`)}>{t("prod.view")}</LinkTxt><PostToWhsto id={server.id} title={pick(server.title, lang, s.defaultLocale)} /></>}</Row>}
    {server?.moderation === "removed" && <Note bad><Txt color={c.bad}>{t("prod.removed", { reason: server.moderationReason ?? "" })}</Txt>{can(s.role, "store.update") && <Appeal storeId={s.id} productId={server.id} />}</Note>}{live && s.status !== "active" && <Note>{t("prod.store_unpublished")}</Note>}

    <View style={{ gap: 10 }}><H size={18}>{t("prod.images")}</H>{d.images.length > 1 && <Txt size={14} dim>{t("prod.images_hint")}</Txt>}<Row style={{ alignItems: "flex-start" }}>{d.images.map((im, i) => <View key={im.mediaId} style={{ width: 96 }}><Img url={im.url} size={96} label={t("product.image", { n: i + 1 })} />{writable && <>{i > 0 && <LinkTxt onPress={() => patch({ images: [im, ...d.images.filter((x) => x !== im)] })}>{t("prod.move_first")}</LinkTxt>}<LinkTxt onPress={() => patch({ images: d.images.filter((x) => x !== im) })}>{t("c.remove")}</LinkTxt></>}</View>)}{add.busy && <View style={{ width: 96, height: 120, justifyContent: "center" }}><ActivityIndicator color={c.main} accessibilityLabel={t("sell.uploading")} /></View>}</Row>
      {writable && d.images.length < MAX_IMAGES && <Row><Btn title={t("photo.camera")} disabled={busy} onPress={() => void add.run(true)} /><Btn title={t("photo.library")} disabled={busy} onPress={() => void add.run(false)} /></Row>}<ErrorNote error={add.error} /></View>

    <View pointerEvents={writable ? "auto" : "none"} style={{ gap: 14 }}><Row style={{ gap: 6 }}>{(Object.keys(LANGS) as Lang[]).map((k) => <Pressable key={k} accessibilityRole="tab" accessibilityState={{ selected: tab === k }} onPress={() => setTab(k)} style={{ minHeight: 44, paddingHorizontal: 14, justifyContent: "center", borderRadius: 8, backgroundColor: tab === k ? c.street : "transparent" }}><Txt w={tab === k ? 700 : 400}>{LANGS[k]}{d.title[k]?.trim() ? " ✓" : ""}</Txt></Pressable>)}</Row>
      <Field label={t("prod.title")} maxLength={200} {...dir} value={d.title[tab] ?? ""} onChangeText={(v) => patch({ title: { ...d.title, [tab]: v } })} /><Field label={t("prod.description")} optional multiline maxLength={10000} {...dir} value={d.description[tab] ?? ""} onChangeText={(v) => patch({ description: { ...d.description, [tab]: v } })} />
      {!!cats.data?.items.length && <Select label={t("prod.category")} optional empty={t("prod.no_category")} value={d.categoryId} onChange={(categoryId) => patch({ categoryId })} options={cats.data.items.map((x) => ({ value: x.id, label: pick(x.name, lang) }))} />}

      <H size={18}>{t("prod.variants")}</H>{!d.options.length && <Txt size={14} dim>{t("prod.options_hint")}</Txt>}
      {d.options.map((o, i) => <View key={i} style={{ flexDirection: "row", gap: 12, alignItems: "flex-end" }}><View style={{ flex: 1 }}><Field label={t("prod.option_name")} placeholder={t("prod.option_sample")} maxLength={40} value={o} onChangeText={(v) => patch({ options: d.options.map((x, j) => (j === i ? v : x)) })} /></View><LinkTxt onPress={() => patch({ options: d.options.filter((_, j) => j !== i), variants: d.variants.map((v) => ({ ...v, values: v.values.filter((_, j) => j !== i) })) })}>{t("c.remove")}</LinkTxt></View>)}
      {d.options.length < 3 && writable && <Btn icon="plus" title={t("prod.add_option")} onPress={() => patch({ options: [...d.options, ""], variants: d.variants.map((v) => ({ ...v, values: [...v.values, ""] })) })} />}
      {d.variants.map((v) => <View key={v.key} style={{ gap: 12, borderWidth: at === v.key ? 2 : 1, borderColor: at === v.key ? c.bad : c.line, borderRadius: 10, padding: 12 }}>
        {d.options.map((o, i) => <Field key={i} label={o.trim() || t("prod.option_name")} maxLength={60} value={v.values[i] ?? ""} onChangeText={(x) => variant(v.key, { values: d.options.map((_, j) => (j === i ? x : v.values[j] ?? "")) })} />)}
        <Field label={t("prod.price", { currency: s.currency })} ltr keyboardType="decimal-pad" value={v.price} onChangeText={(price) => variant(v.key, { price })} /><Field label={t("prod.compare")} optional ltr keyboardType="decimal-pad" value={v.compareAt} onChangeText={(compareAt) => variant(v.key, { compareAt })} /><Field label={t("prod.sku")} optional ltr autoCapitalize="characters" maxLength={64} value={v.sku} onChangeText={(sku) => variant(v.key, { sku })} />
        {!v.id && v.trackStock && <Field label={t("prod.stock")} ltr keyboardType="number-pad" maxLength={7} value={v.stock} onChangeText={(stock) => variant(v.key, { stock })} />}<Check label={t("prod.track")} checked={v.trackStock} onChange={(trackStock) => variant(v.key, { trackStock })} />
        {v.id ? <Check label={t("prod.on_sale")} checked={v.active} onChange={(active) => variant(v.key, { active })} /> : d.variants.length > 1 && <LinkTxt onPress={() => patch({ variants: d.variants.filter((x) => x.key !== v.key) })}>{t("c.remove")}</LinkTxt>}</View>)}
      {!!d.options.length && writable && <Btn icon="plus" title={t("prod.add_variant")} onPress={() => patch({ variants: [...d.variants, { ...blankVariant(d.options.map(() => "")), price: d.variants.at(-1)?.price ?? "" }] })} />}</View>
    {server && d.variants.filter((v) => v.id && v.trackStock).map((v) => <Row key={v.key} style={{ justifyContent: "space-between" }}><Txt>{v.values.filter(Boolean).join(" / ")} <Txt w={700}>{t("prod.on_hand", { n: v.onHand })}</Txt></Txt><LinkTxt onPress={() => setStockOf(v.id)}>{t(canStock ? "stock.adjust" : "stock.history")}</LinkTxt></Row>)}
    {writable && server && <View style={{ gap: 10 }}>{live ? <Btn title={t("prod.hide")} disabled={busy} onPress={() => void save.run("draft")} /> : <Btn title={t("prod.publish")} disabled={busy} onPress={() => void save.run("active")} />}{server.status !== "archived" && <Btn kind="risk" title={t("prod.archive")} disabled={busy} onPress={() => void save.run("archived")} />}</View>}
    {stockV && <StockSheet storeId={s.id} variantId={stockV.id!} onHand={stockV.onHand} canEdit={canStock} close={() => setStockOf(undefined)} done={(n) => { variant(stockV.key, { onHand: n }); setServer((p) => p && { ...p, variants: p.variants.map((x) => (x.id === stockV.id ? { ...x, stock: n } : x)) }); }} />}</Screen>;
}
