/**
 * إدارة الهدايا: الكتالوج (إضافة، تعديل، تفعيل، ترتيب، حذف/أرشفة)، رفع الأيقونة وملف SVGA والصوت بعد فحصها على الخادم،
 * معاينة الحركة كما يراها المستخدمون، ومراقبة معاملات الإرسال في كل الأقسام.
 */
import { useEffect, useRef, useState } from "react";
import { api } from "../../lib/api";
import { errorText } from "../../lib/errors";
import { useI18n, useLocalized } from "../../lib/i18n";
import { fmtDate, fmtNum } from "../../lib/format";
import { giftAsset, loadSvga, playSvga } from "../../lib/svga";
import { Async, Empty, ErrorState, Field, Loading, Modal, Tabs, useAsync, useToast } from "../../components/ui";
import { Icon } from "../../components/Icon";
import { Head, type Loc } from "./shared";

const RARITIES = ["common", "rare", "epic", "legendary", "mythic"];
const CATEGORIES = ["classic", "roses", "bouquets", "hearts", "stars", "premium", "animated", "rare", "seasonal", "exclusive"];
type AGift = {
  id: string; slug: string; name: Loc; category: string; priceCoins: number; diamondsValue: number; iconUrl: string; rarity: string; active: boolean; sort: number;
  animationUrl: string | null; animFormat: string; soundUrl: string | null; fullscreen: boolean; durationMs: number | null; source: string; licenseNote: string | null; archivedAt: string | null;
  sends30d: number; quantity30d: number; coins30d: number;
};
type Tx = { id: string; quantity: number; coins: string | number; diamonds: string | number; createdAt: string; liveId: string | null; voiceRoomId: string | null; gameRoomId: string | null; conversationId: string | null; postId: string | null; storyId: string | null;
  gift: { id: string; slug: string; name: Loc; iconUrl: string; rarity: string }; sender: { username: string; displayName: string }; receiver: { username: string; displayName: string } };
const ctxOf = (x: Tx) => x.liveId ? "live" : x.voiceRoomId ? "voice" : x.gameRoomId ? "game" : x.conversationId ? "chat" : x.postId ? "post" : x.storyId ? "story" : "profile";

export default function GiftsAdmin() {
  const { t } = useI18n();
  const [tab, setTab] = useState<"catalog" | "archived" | "tx">("catalog");
  return (
    <>
      <Tabs value={tab} onChange={setTab} items={[["catalog", t("giftAdmin.catalog")], ["archived", t("giftAdmin.archived")], ["tx", t("giftAdmin.transactions")]]} />
      {tab === "tx" ? <GiftTransactions /> : <Catalog archived={tab === "archived"} key={tab} />}
    </>
  );
}

function Catalog({ archived }: { archived: boolean }) {
  const { t, locale } = useI18n();
  const L = useLocalized();
  const toast = useToast();
  const s = useAsync(() => api<{ items: AGift[] }>("/admin/gifts", { query: { archived: String(archived) } }), [archived]);
  const [edit, setEdit] = useState<AGift | "new" | null>(null);
  const [preview, setPreview] = useState<AGift | null>(null);
  const run = async (fn: () => Promise<unknown>, ok?: string) => { try { await fn(); if (ok) toast(ok); s.reload(); } catch (x) { toast(errorText(x, t)); } };
  const toggle = (g: AGift) => run(() => api(`/admin/gifts/${g.id}`, { method: "PATCH", body: { active: !g.active } }));
  const remove = (g: AGift) => { if (!confirm(t("giftAdmin.archiveConfirm", { name: L(g.name) }))) return; void run(async () => { const r = await api<{ archived: boolean }>(`/admin/gifts/${g.id}`, { method: "DELETE" }); toast(t(r.archived ? "giftAdmin.archivedMsg" : "giftAdmin.deletedMsg")); }); };
  const move = (items: AGift[], i: number, d: -1 | 1) => {
    const ids = items.map((g) => g.id);
    const j = i + d;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    void run(() => api("/admin/gifts/order", { method: "PUT", body: { ids } }), t("giftAdmin.orderSaved"));
  };
  return (
    <>
      <Head title={t("admin.gifts")}>{!archived && <button className="btn btn-primary btn-sm" onClick={() => setEdit("new")}><Icon name="plus" size={16} /> {t("admin.giftNew")}</button>}</Head>
      <Async s={s}>{(d) => d.items.length === 0 ? <Empty icon="gift" title={t("common.empty")} /> : (
        <div className="table-wrap"><table className="table"><thead><tr><th>{t("admin.gifts")}</th><th>{t("admin.priceCoins")}</th><th>{t("admin.rarity")}</th><th>{t("giftAdmin.animation")}</th><th>{t("admin.sends30")}</th><th>{t("common.status")}</th><th /></tr></thead>
          <tbody>{d.items.map((g, i) => (
            <tr key={g.id} data-testid={`admin-gift-${g.slug}`}>
              <td><div className="row-2">
                <button type="button" className="icon-btn" style={{ width: 44, height: 44 }} onClick={() => setPreview(g)} aria-label={t("gifts.preview")} title={t("gifts.preview")}><img src={giftAsset(g.iconUrl) ?? ""} alt="" width={36} height={36} /></button>
                <div><b>{L(g.name)}</b><div className="xs faint">{g.slug} · {CATEGORIES.includes(g.category) ? t(`gifts.cat.${g.category}`) : g.category}</div></div></div></td>
              <td>{fmtNum(g.priceCoins, locale)}</td>
              <td className="small">{RARITIES.includes(g.rarity) ? t(`admin.rarities.${g.rarity}`) : g.rarity}</td>
              <td className="small">{g.animFormat === "svga" || g.animFormat === "webp" ? <span className="row" style={{ gap: 4, flexWrap: "wrap" }}><span className="badge badge-purple">{g.animFormat === "webp" ? "WebP" : "SVGA"}</span>{g.fullscreen && <span className="badge">{t("giftAdmin.fullscreen")}</span>}</span> : <span className="faint">{t("giftAdmin.noAnim")}</span>}
                {g.source !== "whsto" && <div className="xs" style={{ color: "var(--warning, #c98a00)" }} title={g.licenseNote ?? ""}>⚠ {g.source}</div>}</td>
              <td className="small">{fmtNum(g.sends30d, locale)} · <Icon name="coin" size={13} /> {fmtNum(g.coins30d, locale)}</td>
              <td>{g.active ? <span className="badge badge-success">{t("admin.activeTag")}</span> : <span className="badge">{t("admin.inactive")}</span>}</td>
              <td><div className="row" style={{ flexWrap: "wrap" }}>
                {archived ? <button className="btn btn-sm" onClick={() => run(() => api(`/admin/gifts/${g.id}/restore`, { method: "POST" }))}>{t("giftAdmin.restore")}</button> : <>
                  <button className="btn btn-ghost btn-sm" onClick={() => setEdit(g)}>{t("common.edit")}</button>
                  <button className="btn btn-sm" onClick={() => toggle(g)}>{g.active ? t("admin.deactivate") : t("admin.activate")}</button>
                  <button className="icon-btn" disabled={i === 0} onClick={() => move(d.items, i, -1)} aria-label={t("giftAdmin.moveUp")} title={t("giftAdmin.moveUp")}>↑</button>
                  <button className="icon-btn" disabled={i === d.items.length - 1} onClick={() => move(d.items, i, 1)} aria-label={t("giftAdmin.moveDown")} title={t("giftAdmin.moveDown")}>↓</button>
                  <button className="icon-btn" onClick={() => remove(g)} aria-label={t("common.delete")} title={t("common.delete")}><Icon name="trash" size={16} /></button>
                </>}
              </div></td>
            </tr>
          ))}</tbody></table></div>
      )}</Async>
      {edit && <GiftForm gift={edit === "new" ? null : edit} onClose={() => setEdit(null)} onSaved={() => { setEdit(null); s.reload(); }} />}
      {preview && <PreviewModal g={preview} onClose={() => setPreview(null)} />}
    </>
  );
}

function PreviewModal({ g, onClose }: { g: Pick<AGift, "iconUrl" | "animationUrl" | "animFormat" | "name"> & Partial<Pick<AGift, "source" | "licenseNote">>; onClose: () => void }) {
  const { t } = useI18n();
  const L = useLocalized();
  const ref = useRef<HTMLCanvasElement>(null);
  const [err, setErr] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  useEffect(() => {
    if (g.animFormat !== "svga" || !g.animationUrl) return;
    let stop = () => {}, alive = true;
    loadSvga(g.animationUrl).then((l) => {
      if (!alive || !ref.current) return;
      setInfo(`${t("giftAdmin.fps", { fps: l.movie.fps, frames: l.movie.frames, w: l.movie.width, h: l.movie.height })}${l.audio.length ? ` · ${t("giftAdmin.withSound")}` : ""} · ${(l.bytes / 1024).toFixed(0)} KB`);
      stop = playSvga(ref.current, l, {});
    }).catch(() => alive && setErr(t("gifts.loadFailed")));
    return () => { alive = false; stop(); };
  }, [g.animationUrl, round]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Modal title={L(g.name)} onClose={onClose}>
      <div className="stack" style={{ justifyItems: "center" }}>
        {g.animFormat === "svga" && g.animationUrl ? (err ? <div className="alert alert-error">{err}</div> : <canvas ref={ref} style={{ width: 280, height: 420, background: "#120c1e", borderRadius: 16 }} data-testid="admin-gift-canvas" />)
          : g.animFormat === "webp" && g.animationUrl ? <img src={giftAsset(g.animationUrl) ?? ""} alt="" width={280} height={280} style={{ background: "#120c1e", borderRadius: 16 }} data-testid="admin-gift-webp" />
          : <img src={giftAsset(g.iconUrl) ?? ""} alt="" width={160} height={160} />}
        {g.licenseNote && g.source && g.source !== "whsto" && <div className="xs muted" style={{ maxWidth: 320, textAlign: "center" }} dir="ltr">{g.licenseNote}</div>}
        {info && <div className="xs muted">{info}</div>}
        {g.animFormat === "svga" && <button className="btn btn-sm" onClick={() => setRound((r) => r + 1)}><Icon name="refresh" size={14} /> {t("gifts.replay")}</button>}
      </div>
    </Modal>
  );
}

/** حقل رفع أصل: يرسل الملف للخادم الذي يفحص محتواه الفعلي ويعيد رابطه */
function AssetField({ label, kind, value, accept, onChange, onMeta }: { label: string; kind: "icon" | "animation" | "sound"; value: string; accept: string; onChange: (v: string) => void; onMeta?: (m: Record<string, unknown>) => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const inp = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const up = async (f?: File) => {
    if (!f) return;
    setBusy(true); setErr(null);
    const form = new FormData(); form.append("file", f);
    try {
      const r = await api<{ url: string } & Record<string, unknown>>("/admin/gifts/assets", { form, query: { kind } });
      onChange(r.url); onMeta?.(r); toast(t("giftAdmin.uploaded"));
    } catch (x) { setErr(errorText(x, t)); } finally { setBusy(false); }
  };
  return (
    <Field label={label} error={err}>
      <div className="row" style={{ gap: 6 }}>
        <input className="input grow" dir="ltr" value={value} onChange={(e) => onChange(e.target.value)} maxLength={500} />
        <input ref={inp} type="file" hidden accept={accept} onChange={(e) => { void up(e.target.files?.[0]); e.target.value = ""; }} data-testid={`upload-${kind}`} />
        <button type="button" className="btn btn-sm" disabled={busy} onClick={() => inp.current?.click()}><Icon name="upload" size={14} /> {busy ? t("giftAdmin.uploading") : t("giftAdmin.upload")}</button>
      </div>
    </Field>
  );
}

function GiftForm({ gift, onClose, onSaved }: { gift: AGift | null; onClose: () => void; onSaved: () => void }) {
  const { t } = useI18n();
  const [f, setF] = useState({
    slug: gift?.slug ?? "", ar: gift?.name.ar ?? "", en: gift?.name.en ?? "", fr: gift?.name.fr ?? "", priceCoins: String(gift?.priceCoins ?? 10), category: gift?.category ?? "classic",
    iconUrl: gift?.iconUrl ?? "", rarity: gift?.rarity ?? "common", sort: String(gift?.sort ?? 0), animationUrl: gift?.animationUrl ?? "", soundUrl: gift?.soundUrl ?? "",
    fullscreen: !!gift?.fullscreen, durationMs: gift?.durationMs ? String(gift.durationMs) : "", source: gift?.source ?? "whsto", licenseNote: gift?.licenseNote ?? "",
  });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF((x) => ({ ...x, [k]: e.target.value }));
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const priceCoins = Number(f.priceCoins), sort = Number(f.sort), durationMs = f.durationMs ? Number(f.durationMs) : null;
    if (!f.ar.trim() || !f.en.trim() || !f.fr.trim() || !f.iconUrl.trim() || !(priceCoins >= 1) || (!gift && !/^[a-z0-9_-]{2,48}$/.test(f.slug))) return setErr(t("common.required"));
    setBusy(true); setErr(null);
    const anim = f.animationUrl.trim();
    const body = {
      name: { ar: f.ar.trim(), en: f.en.trim(), fr: f.fr.trim() }, priceCoins, category: f.category, iconUrl: f.iconUrl.trim(), rarity: f.rarity, sort: Number.isFinite(sort) ? sort : 0,
      animationUrl: anim || null, animFormat: anim ? (/\.webp(\?|$)/i.test(anim) ? "webp" : "svga") : "none", soundUrl: f.soundUrl.trim() || null, fullscreen: f.fullscreen, durationMs: durationMs && durationMs >= 300 ? Math.min(20000, durationMs) : null,
      source: f.source.trim() || "whsto", licenseNote: f.licenseNote.trim() || null,
    };
    try {
      if (gift) await api(`/admin/gifts/${gift.id}`, { method: "PATCH", body });
      else await api("/admin/gifts", { body: { ...body, slug: f.slug, active: false } }); // تُنشأ معطّلة حتى يعاينها المشرف ويفعّلها
      onSaved();
    } catch (x) { setErr(errorText(x, t)); setBusy(false); }
  };
  return (
    <Modal title={gift ? t("common.edit") : t("admin.giftNew")} onClose={onClose}>
      <form className="stack" onSubmit={submit}>
        {!gift && <Field label={t("admin.slug")}><input className="input" dir="ltr" value={f.slug} onChange={set("slug")} maxLength={48} autoFocus /></Field>}
        <div className="grid-3">
          <Field label="العربية"><input className="input" value={f.ar} onChange={set("ar")} maxLength={40} /></Field>
          <Field label="English"><input className="input" dir="ltr" value={f.en} onChange={set("en")} maxLength={40} /></Field>
          <Field label="Français"><input className="input" dir="ltr" value={f.fr} onChange={set("fr")} maxLength={40} /></Field>
        </div>
        <div className="grid-3">
          <Field label={t("admin.priceCoins")}><input className="input" type="number" min={1} value={f.priceCoins} onChange={set("priceCoins")} /></Field>
          <Field label={t("admin.rarity")}><select className="input" value={f.rarity} onChange={set("rarity")}>{RARITIES.map((r) => <option key={r} value={r}>{t(`admin.rarities.${r}`)}</option>)}</select></Field>
          <Field label={t("giftAdmin.category")}><select className="input" value={f.category} onChange={set("category")}>{[...new Set([...CATEGORIES, f.category])].map((c) => <option key={c} value={c}>{CATEGORIES.includes(c) ? t(`gifts.cat.${c}`) : c}</option>)}</select></Field>
        </div>
        <AssetField label={t("giftAdmin.icon")} kind="icon" accept="image/png,image/webp,image/jpeg" value={f.iconUrl} onChange={(v) => setF((x) => ({ ...x, iconUrl: v }))} />
        <AssetField label={t("giftAdmin.animation")} kind="animation" accept=".svga,.webp" value={f.animationUrl} onChange={(v) => setF((x) => ({ ...x, animationUrl: v }))}
          onMeta={(m) => typeof m.durationMs === "number" && setF((x) => ({ ...x, durationMs: String(Math.min(20000, Math.max(300, m.durationMs as number))) }))} />
        <AssetField label={t("giftAdmin.sound")} kind="sound" accept="audio/mpeg,.mp3" value={f.soundUrl} onChange={(v) => setF((x) => ({ ...x, soundUrl: v }))} />
        <div className="grid-3">
          <Field label={t("giftAdmin.duration")}><input className="input" type="number" min={300} max={20000} value={f.durationMs} onChange={set("durationMs")} /></Field>
          <Field label={t("admin.sortOrder")}><input className="input" type="number" value={f.sort} onChange={set("sort")} /></Field>
          <Field label={t("giftAdmin.source")}><input className="input" dir="ltr" value={f.source} onChange={set("source")} maxLength={24} /></Field>
        </div>
        <label className="row"><input type="checkbox" checked={f.fullscreen} onChange={(e) => setF((x) => ({ ...x, fullscreen: e.target.checked }))} /> {t("giftAdmin.fullscreen")}</label>
        <Field label={t("giftAdmin.license")}><textarea className="textarea" rows={2} value={f.licenseNote} onChange={set("licenseNote")} maxLength={500} /></Field>
        {f.source.trim() && f.source.trim() !== "whsto" && <div className="alert alert-info small">{t("giftAdmin.licenseWarn")}</div>}
        {err && <div className="alert alert-error">{err}</div>}
        <div className="row">
          {f.animationUrl.trim() && <button type="button" className="btn" onClick={() => setPreview(true)}><Icon name="play" size={14} /> {t("gifts.preview")}</button>}
          <button className="btn btn-primary grow" disabled={busy}>{busy ? t("common.loading") : t("common.save")}</button>
        </div>
      </form>
      {preview && <PreviewModal g={{ iconUrl: f.iconUrl, animationUrl: f.animationUrl.trim(), animFormat: /\.webp(\?|$)/i.test(f.animationUrl.trim()) ? "webp" : "svga", name: { ar: f.ar, en: f.en, fr: f.fr } }} onClose={() => setPreview(false)} />}
    </Modal>
  );
}

function GiftTransactions() {
  const { t, locale } = useI18n();
  const L = useLocalized();
  const [ctx, setCtx] = useState("");
  const [items, setItems] = useState<Tx[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [err, setErr] = useState<unknown>(null);
  const load = async (c: string | null) => {
    try {
      const r = await api<{ items: Tx[]; nextCursor: string | null }>("/admin/gifts/transactions", { query: { context: ctx || undefined, cursor: c ?? undefined } });
      setItems((x) => (c ? [...x, ...r.items] : r.items)); setCursor(r.nextCursor); setState("ready");
    } catch (e) { setErr(e); setState("error"); }
  };
  useEffect(() => { setState("loading"); void load(null); }, [ctx]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <>
      <Head title={t("giftAdmin.transactions")}>
        <select className="input" style={{ width: "auto" }} value={ctx} onChange={(e) => setCtx(e.target.value)} aria-label={t("giftAdmin.context")}>
          <option value="">{t("giftAdmin.all")}</option>
          {["live", "voice", "game", "chat", "post", "story", "profile"].map((c) => <option key={c} value={c}>{t(`giftAdmin.ctx.${c}`)}</option>)}
        </select>
      </Head>
      {state === "loading" ? <Loading lines={3} /> : state === "error" ? <ErrorState error={err} onRetry={() => load(null)} /> : items.length === 0 ? <Empty icon="gift" title={t("common.empty")} /> : (
        <div className="table-wrap"><table className="table"><thead><tr><th>{t("admin.gifts")}</th><th>{t("giftAdmin.sender")}</th><th>{t("giftAdmin.receiver")}</th><th>{t("giftAdmin.context")}</th><th>{t("admin.priceCoins")}</th><th>{t("giftAdmin.when")}</th></tr></thead>
          <tbody>{items.map((x) => (
            <tr key={x.id}>
              <td><div className="row-2"><img src={giftAsset(x.gift.iconUrl) ?? ""} alt="" width={28} height={28} /><span>{L(x.gift.name)} ×{x.quantity}</span></div></td>
              <td className="small">{x.sender.displayName} <span className="faint">@{x.sender.username}</span></td>
              <td className="small">{x.receiver.displayName} <span className="faint">@{x.receiver.username}</span></td>
              <td className="small">{t(`giftAdmin.ctx.${ctxOf(x)}`)}</td>
              <td className="small"><Icon name="coin" size={13} /> {fmtNum(Number(x.coins), locale)}</td>
              <td className="small">{fmtDate(x.createdAt, locale)}</td>
            </tr>
          ))}</tbody></table>
          {cursor && <button className="btn btn-ghost btn-block" onClick={() => load(cursor)}>{t("common.loadMore")}</button>}
        </div>
      )}
    </>
  );
}
