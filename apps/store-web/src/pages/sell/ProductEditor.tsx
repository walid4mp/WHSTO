import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { can, endpoints as E, type MerchantProduct } from "@whsto/store-api";
import { store } from "../../lib/api";
import { blankDraft, blankVariant, changed, fromProduct, toInput, type Draft, type DraftVariant } from "../../lib/draft";
import { LANGS, useT, type Lang } from "../../lib/i18n";
import { pick, useAction, useLoad } from "../../lib/util";
import { ImagePick } from "../../ImagePick";
import { Area, Check, ErrorNote, Icon, Input, Load, onSubmit, Select, Submit, useToast } from "../../ui";
import { Appeal } from "./Appeal";
import type { Panel } from "./Manage";
import { StockDialog } from "./Stock";

export default function ProductEditor(p: Panel) {
  const { productId } = useParams(), storeId = p.s.id;
  const l = useLoad(productId ?? "new", async () => (productId ? (await store.call(E.merchantProduct, { params: { storeId, productId } })).product : null));
  return <Load of={l}>{(d) => <Editor key={d?.id ?? "new"} {...p} initial={d} />}</Load>;
}

function Editor({ s, locked, initial }: Panel & { initial: MerchantProduct | null }) {
  const { t } = useT(), nav = useNavigate(), toast = useToast(), params = { storeId: s.id };
  const [server, setServer] = useState(initial), [d, set] = useState<Draft>(() => (initial ? fromProduct(initial) : blankDraft())), [tab, setTab] = useState<Lang>(s.defaultLocale), [at, setAt] = useState<string>(), [stockOf, setStockOf] = useState<string>(), [uploading, setUploading] = useState(false);
  const cats = useLoad("cats", () => store.call(E.categories, {})), writable = !locked && can(s.role, "products.write"), canStock = !locked && can(s.role, "inventory.write");
  const patch = (x: Partial<Draft>) => set((p) => ({ ...p, ...x })), variant = (key: string, x: Partial<DraftVariant>) => set((p) => ({ ...p, variants: p.variants.map((v) => (v.key === key ? { ...v, ...x } : v)) }));

  const save = useAction(async (status?: "draft" | "active" | "archived") => {
    setAt(undefined);
    const r = toInput(d, s.currency);
    if ("problem" in r) { setAt(r.at); throw r.problem; }
    const { variants, ...top } = r.input;
    let cur = server;
    if (!cur) {
      cur = (await store.call(E.createProduct, { params, body: { ...top, variants: variants.map((v) => ({ ...v.fields, initialStock: v.initialStock })) } })).product;
    } else {
      const productId = cur.id, before = toInput(fromProduct(cur), s.currency), old = "input" in before ? before.input : null;
      try {
        // إيقاف نوع قبل إضافة بديل له الخيارات نفسها، ثم البقية
        for (const v of [...variants].sort((a, b) => Number(a.active) - Number(b.active))) {
          const was = old?.variants.find((x) => x.id === v.id);
          if (v.id) { const body = { ...(was ? changed(v.fields, was.fields) : v.fields), ...(was?.active === v.active ? {} : { active: v.active }) }; if (Object.keys(body).length) cur = (await store.call(E.updateVariant, { params: { ...params, variantId: v.id }, body })).product; }
        }
        for (const v of variants.filter((x) => !x.id)) {
          const known = new Set(cur.variants.map((x) => x.id));
          cur = (await store.call(E.createVariant, { params: { ...params, productId }, body: { ...v.fields, initialStock: v.initialStock } })).product;
          const made = cur.variants.find((x) => !known.has(x.id));
          if (made) variant(v.key, { id: made.id, onHand: made.stock, stock: "0" }); // إن فشلت خطوة لاحقة لا يُنشأ مرتين
        }
        const body = { ...(old ? changed(top, { title: old.title, description: old.description, categoryId: old.categoryId, mediaIds: old.mediaIds }) : top), ...(status && status !== cur.status ? { status } : {}) };
        if (Object.keys(body).length) cur = (await store.call(E.updateProduct, { params: { ...params, productId }, body })).product;
      } finally { setServer(cur); }
    }
    if (!server && status === "active") {
      const id = cur.id;
      try { cur = (await store.call(E.updateProduct, { params: { ...params, productId: id }, body: { status } })).product; } catch (e) { nav(`/sell/${s.id}/products/${id}`, { replace: true }); throw e; }
    }
    setServer(cur); set(fromProduct(cur));
    toast(t(status === "active" ? "prod.published" : status === "archived" ? "prod.archived" : status === "draft" && server ? "prod.hidden" : "c.saved"));
    if (!server) nav(`/sell/${s.id}/products/${cur.id}`, { replace: true });
  });
  const busy = save.busy || uploading, live = server?.status === "active", stockV = d.variants.find((v) => v.id && v.id === stockOf);

  return <><form className="form editor" onSubmit={onSubmit(() => save.run(server ? undefined : "active"))}>
    <p><Link to={`/sell/${s.id}/products`}>{t("sell.tab.products")}</Link></p>
    <h2>{t(server ? "prod.edit" : "prod.new")} {server && <span className={`tag ${server.status}`}>{t(`prod.status.${server.status}`)}</span>}</h2>
    {server?.moderation === "removed" && <p className="note bad">{t("prod.removed", { reason: server.moderationReason ?? "" })}{can(s.role, "store.update") && <Appeal storeId={s.id} productId={server.id} />}</p>}
    {live && s.status !== "active" && <p className="note">{t("prod.store_unpublished")}</p>}
    <fieldset disabled={!writable || save.busy} className="plain">
      <div className="langs" role="group" aria-label={t("prod.languages")}>{(Object.keys(LANGS) as Lang[]).map((k) => <button type="button" key={k} aria-pressed={tab === k} onClick={() => setTab(k)}>{LANGS[k]}{d.title[k]?.trim() ? " ✓" : ""}</button>)}</div>
      <Input label={t("prod.title")} lang={tab} dir={tab === "ar" ? "rtl" : "ltr"} required={false} maxLength={200} value={d.title[tab] ?? ""} onText={(v) => patch({ title: { ...d.title, [tab]: v } })} />
      <Area label={t("prod.description")} optional lang={tab} dir={tab === "ar" ? "rtl" : "ltr"} rows={5} maxLength={10000} value={d.description[tab] ?? ""} onText={(v) => patch({ description: { ...d.description, [tab]: v } })} />
      {!!cats.data?.items.length && <Select label={t("prod.category")} optional value={d.categoryId} onText={(categoryId) => patch({ categoryId })}><option value="">{t("prod.no_category")}</option>{cats.data.items.map((c) => <option key={c.id} value={c.id}>{pick(c.name, tab)}</option>)}</Select>}

      <h3>{t("prod.images")}</h3>
      {d.images.length > 1 && <small>{t("prod.images_hint")}</small>}
      <ul className="pics">{d.images.map((im, i) => <li key={im.mediaId}><img src={im.url} alt={t("product.image", { n: i + 1 })} />{i > 0 && <button type="button" onClick={() => patch({ images: [im, ...d.images.filter((x) => x !== im)] })}>{t("prod.move_first")}</button>}<button type="button" onClick={() => patch({ images: d.images.filter((x) => x !== im) })}>{t("c.remove")}</button></li>)}</ul>
      {writable && <ImagePick multiple disabled={d.images.length >= 10} onBusy={setUploading} onAdd={(im) => set((p) => (p.images.length >= 10 || p.images.some((x) => x.mediaId === im.mediaId) ? p : { ...p, images: [...p.images, im] }))} />}

      <h3>{t("prod.variants")}</h3>
      {!d.options.length && <small>{t("prod.options_hint")}</small>}
      {d.options.map((o, i) => <div className="optrow" key={i}><Input label={t("prod.option_name")} placeholder={t("prod.option_sample")} maxLength={40} value={o} onText={(v) => patch({ options: d.options.map((x, j) => (j === i ? v : x)) })} />
        <button type="button" className="btn" onClick={() => patch({ options: d.options.filter((_, j) => j !== i), variants: d.variants.map((v) => ({ ...v, values: v.values.filter((_, j) => j !== i) })) })}>{t("c.remove")}</button></div>)}
      {d.options.length < 3 && writable && <button type="button" className="btn" onClick={() => patch({ options: [...d.options, ""], variants: d.variants.map((v) => ({ ...v, values: [...v.values, ""] })) })}><Icon name="plus" />{t("prod.add_option")}</button>}
      {d.variants.map((v) => <div className={`variant${at === v.key ? " wrong" : ""}`} key={v.key}>
        {d.options.map((o, i) => <Input key={i} label={o.trim() || t("prod.option_name")} maxLength={60} required={false} value={v.values[i] ?? ""} onText={(x) => variant(v.key, { values: d.options.map((_, j) => (j === i ? x : v.values[j] ?? "")) })} />)}
        <Input label={t("prod.price", { currency: s.currency })} inputMode="decimal" dir="ltr" required={false} value={v.price} onText={(price) => variant(v.key, { price })} />
        <Input label={t("prod.compare")} optional inputMode="decimal" dir="ltr" value={v.compareAt} onText={(compareAt) => variant(v.key, { compareAt })} />
        <Input label={t("prod.sku")} optional dir="ltr" maxLength={64} value={v.sku} onText={(sku) => variant(v.key, { sku })} />
        {!v.id && v.trackStock && <Input label={t("prod.stock")} inputMode="numeric" dir="ltr" required={false} value={v.stock} onText={(stock) => variant(v.key, { stock })} />}
        <div className="vfoot"><Check label={t("prod.track")} checked={v.trackStock} onChange={(trackStock) => variant(v.key, { trackStock })} />
          {v.id ? <Check label={t("prod.on_sale")} checked={v.active} onChange={(active) => variant(v.key, { active })} /> : d.variants.length > 1 && <button type="button" className="link" onClick={() => patch({ variants: d.variants.filter((x) => x.key !== v.key) })}>{t("c.remove")}</button>}</div>
      </div>)}
      {!!d.options.length && writable && <button type="button" className="btn" onClick={() => patch({ variants: [...d.variants, { ...blankVariant(d.options.map(() => "")), price: d.variants.at(-1)?.price ?? "" }] })}><Icon name="plus" />{t("prod.add_variant")}</button>}
    </fieldset>
    {server && <ul className="lines stock">{d.variants.filter((v) => v.id && v.trackStock).map((v) => <li key={v.key}><div>{v.values.filter(Boolean).join(" / ")} <b>{t("prod.on_hand", { n: v.onHand })}</b></div><button type="button" className="btn" onClick={() => setStockOf(v.id)}>{t(canStock ? "stock.adjust" : "stock.history")}</button></li>)}</ul>}
    <ErrorNote error={save.error} />
    {writable && <div className="savebar"><Submit busy={busy}>{t(server ? "c.save" : "prod.publish")}</Submit>
      {!server && <button type="button" className="btn" disabled={busy} onClick={() => void save.run("draft")}>{t("prod.save_draft")}</button>}
      {server && !live && <button type="button" className="btn" disabled={busy} onClick={() => void save.run("active")}>{t("prod.publish")}</button>}
      {live && <button type="button" className="btn" disabled={busy} onClick={() => void save.run("draft")}>{t("prod.hide")}</button>}
      {server && server.status !== "archived" && <button type="button" className="btn" disabled={busy} onClick={() => void save.run("archived")}>{t("prod.archive")}</button>}
      {live && s.status === "active" && server.moderation === "ok" && s.moderation !== "suspended" && <Link to={`/p/${server.id}`}>{t("prod.view")}</Link>}</div>}
  </form>
  {stockV && <StockDialog storeId={s.id} variantId={stockV.id!} onHand={stockV.onHand} canEdit={canStock} close={() => setStockOf(undefined)} done={(n) => { variant(stockV.key, { onHand: n }); setServer((p) => p && { ...p, variants: p.variants.map((x) => (x.id === stockV.id ? { ...x, stock: n } : x)) }); }} />}</>;
}
