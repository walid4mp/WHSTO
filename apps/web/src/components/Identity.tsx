/**
 * الهوية والاكتشاف (الموقع): الجنس، مكتبة صور WHSTO مع القص، الدولة وطلب تغييرها،
 * نطاق انتشار المحتوى، «أصدقاء قد تعرفهم»، وصور حالات الحساب.
 */
import { useEffect, useRef, useState, type PointerEvent as RPointerEvent } from "react";
import { Link } from "react-router-dom";
import { api } from "../lib/api";

const API_BASE = ((import.meta.env.VITE_API_URL as string | undefined) ?? "").replace(/\/$/, "");
import { useAuth } from "../lib/auth";
import { errorText } from "../lib/errors";
import { useI18n } from "../lib/i18n";
import { fmtDate } from "../lib/format";
import { uploadReady } from "../lib/uploads";
import { Async, Avatar, Empty, Field, Modal, Tabs, Verified, useAsync, useToast } from "./ui";
import { Icon } from "./Icon";

export type Gender = "male" | "female" | "unspecified";
export const GENDERS: Gender[] = ["male", "female", "unspecified"];

/** منطقة الجهاز من لغة المتصفح (مثلاً ar-DZ → DZ) — تُرسل عند التسجيل فقط، والخادم يفضّل دولة الشبكة */
export function deviceRegion(): string | undefined {
  try {
    for (const l of navigator.languages ?? [navigator.language]) {
      const r = new Intl.Locale(l).maximize().region;
      if (r && /^[A-Z]{2}$/.test(r)) return r;
    }
  } catch { /* متصفح قديم */ }
  return undefined;
}

export function GenderPicker({ value, onChange, name = "gender" }: { value: Gender | null; onChange: (g: Gender) => void; name?: string }) {
  const { t } = useI18n();
  return (
    <div className="row wrap" role="radiogroup" aria-label={t("idn.gender.title")} data-testid={`${name}-picker`}>
      {GENDERS.map((g) => (
        <button key={g} type="button" role="radio" aria-checked={value === g} data-testid={`${name}-${g}`} className={`chip${value === g ? " active" : ""}`} onClick={() => onChange(g)}>
          <Icon name={g === "male" ? "user" : g === "female" ? "heart" : "shield"} size={14} /> {t(`idn.gender.${g}`)}
        </button>
      ))}
    </div>
  );
}

// ───────── قص الصورة قبل الحفظ ─────────
const CROP = 280, OUT = 512;
function Cropper({ file, onCancel, onDone }: { file: File; onCancel: () => void; onDone: (b: Blob) => void }) {
  const { t } = useI18n();
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pos, setPos] = useState({ x: 0, y: 0 });
  const drag = useRef<{ x: number; y: number; px: number; py: number } | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const url = URL.createObjectURL(file);
    const i = new Image();
    i.onload = () => setImg(i);
    i.src = url;
    return () => URL.revokeObjectURL(url);
  }, [file]);
  const base = img ? CROP / Math.min(img.width, img.height) : 1;
  const clamp = (p: { x: number; y: number }, z = zoom) => {
    if (!img) return p;
    const w = img.width * base * z, h = img.height * base * z;
    const mx = Math.max(0, (w - CROP) / 2), my = Math.max(0, (h - CROP) / 2);
    return { x: Math.min(mx, Math.max(-mx, p.x)), y: Math.min(my, Math.max(-my, p.y)) };
  };
  useEffect(() => {
    const c = canvas.current;
    if (!c || !img) return;
    const ctx = c.getContext("2d")!;
    ctx.clearRect(0, 0, CROP, CROP);
    const w = img.width * base * zoom, h = img.height * base * zoom;
    ctx.drawImage(img, CROP / 2 - w / 2 + pos.x, CROP / 2 - h / 2 + pos.y, w, h);
  }, [img, zoom, pos, base]);
  const down = (e: RPointerEvent) => { (e.target as Element).setPointerCapture(e.pointerId); drag.current = { x: e.clientX, y: e.clientY, px: pos.x, py: pos.y }; };
  const move = (e: RPointerEvent) => { const d = drag.current; if (d) setPos(clamp({ x: d.px + e.clientX - d.x, y: d.py + e.clientY - d.y })); };
  const done = () => {
    if (!img) return;
    const out = document.createElement("canvas");
    out.width = out.height = OUT;
    const k = OUT / CROP, w = img.width * base * zoom * k, h = img.height * base * zoom * k;
    out.getContext("2d")!.drawImage(img, OUT / 2 - w / 2 + pos.x * k, OUT / 2 - h / 2 + pos.y * k, w, h);
    out.toBlob((b) => b && onDone(b), "image/jpeg", 0.9);
  };
  return (
    <div className="stack" style={{ alignItems: "center" }} data-testid="avatar-cropper">
      <div style={{ position: "relative", width: CROP, height: CROP, borderRadius: 16, overflow: "hidden", background: "var(--surface-2)", touchAction: "none", cursor: "grab" }}
        onPointerDown={down} onPointerMove={move} onPointerUp={() => { drag.current = null; }}>
        <canvas ref={canvas} width={CROP} height={CROP} />
        <div aria-hidden style={{ position: "absolute", inset: 0, borderRadius: "50%", boxShadow: "0 0 0 999px rgba(10,6,25,.55)", border: "2px solid var(--gold, #f5c451)" }} />
      </div>
      <label className="row" style={{ gap: 8, width: CROP }}>
        <Icon name="search" size={16} /><span className="xs muted">{t("idn.avatar.zoom")}</span>
        <input type="range" min={1} max={3} step={0.01} value={zoom} style={{ flex: 1 }} data-testid="crop-zoom"
          onChange={(e) => { const z = Number(e.target.value); setZoom(z); setPos((p) => clamp(p, z)); }} />
      </label>
      <div className="row" style={{ gap: 8 }}>
        <button type="button" className="btn btn-ghost" onClick={onCancel}>{t("common.cancel")}</button>
        <button type="button" className="btn btn-primary" onClick={done} disabled={!img} data-testid="crop-save">{t("idn.avatar.save")}</button>
      </div>
    </div>
  );
}

type Asset = { id: string; url: string; category: "male" | "female" | "neutral" };
/** اختيار صورة البروفايل: مكتبة WHSTO، عشوائية، من الجهاز أو الكاميرا مع القص، أو الحذف والعودة للافتراضية */
export function AvatarPicker({ onClose, onChanged }: { onClose: () => void; onChanged?: () => void }) {
  const { t } = useI18n();
  const { user, reload } = useAuth();
  const toast = useToast();
  const g = (user as { gender?: Gender | null } | null)?.gender;
  const [cat, setCat] = useState<Asset["category"]>(g === "female" ? "female" : g === "male" ? "male" : "neutral");
  const lib = useAsync(() => api<{ items: Asset[] }>("/avatars/library"), []);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [pct, setPct] = useState<number | null>(null);
  const gallery = useRef<HTMLInputElement>(null), camera = useRef<HTMLInputElement>(null);
  const run = async (key: string, fn: () => Promise<unknown>, msg = t("idn.avatar.saved")) => {
    setBusy(key);
    try { await fn(); await reload(); onChanged?.(); toast(msg); onClose(); } catch (x) { toast(errorText(x, t)); } finally { setBusy(null); setPct(null); }
  };
  const uploadBlob = (b: Blob) => run("upload", async () => {
    const f = new File([b], "avatar.jpg", { type: "image/jpeg" });
    const m = await uploadReady(f, { purpose: "avatar" }, { onProgress: setPct });
    await api("/me/profile", { method: "PATCH", body: { avatarMediaId: m.id } });
  });
  if (file) return <Modal title={t("idn.avatar.crop")} onClose={() => setFile(null)}><Cropper file={file} onCancel={() => setFile(null)} onDone={uploadBlob} />{pct !== null && <div className="xs muted" style={{ textAlign: "center" }}>{Math.round(pct * 100)}%</div>}</Modal>;
  const items = (lib.data?.items ?? []).filter((a) => a.category === cat);
  return (
    <Modal title={t("idn.avatar.title")} onClose={onClose}>
      <div className="stack" data-testid="avatar-picker">
        <div className="row" style={{ gap: 12 }}>
          <Avatar src={user?.avatarUrl} name={user?.displayName} size={64} />
          <span className="small muted">{t("idn.avatar.hint")}</span>
        </div>
        <div className="row wrap" style={{ gap: 8 }}>
          <button type="button" className="btn btn-ghost btn-sm" disabled={!!busy} onClick={() => run("random", () => api("/me/avatar/random", { method: "POST" }))} data-testid="avatar-random"><Icon name="refresh" size={16} /> {t("idn.avatar.random")}</button>
          <button type="button" className="btn btn-ghost btn-sm" disabled={!!busy} onClick={() => gallery.current?.click()} data-testid="avatar-upload"><Icon name="image" size={16} /> {t("idn.avatar.upload")}</button>
          <button type="button" className="btn btn-ghost btn-sm" disabled={!!busy} onClick={() => camera.current?.click()} data-testid="avatar-camera"><Icon name="camera" size={16} /> {t("idn.avatar.camera")}</button>
          <button type="button" className="btn btn-ghost btn-sm" disabled={!!busy} onClick={() => run("remove", () => api("/me/avatar", { method: "DELETE" }), t("idn.avatar.removed"))} data-testid="avatar-remove"><Icon name="trash" size={16} /> {t("idn.avatar.remove")}</button>
          <input ref={gallery} hidden type="file" accept="image/png,image/jpeg,image/webp" data-testid="avatar-file" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) setFile(f); }} />
          <input ref={camera} hidden type="file" accept="image/*" capture="user" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) setFile(f); }} />
        </div>
        <Tabs value={cat} onChange={setCat} items={[["male", t("idn.avatar.male")], ["female", t("idn.avatar.female")], ["neutral", t("idn.avatar.neutral")]]} />
        <Async s={lib}>{() => (
          <div style={{ maxHeight: "min(340px, 45vh)", overflowY: "auto", padding: 2 }}>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(72px, 1fr))", gap: 10 }} data-testid="avatar-grid">
            {items.map((a) => {
              const on = user?.avatarUrl === a.url;
              return (
                <button key={a.id} type="button" className="avatar-tile" disabled={!!busy} aria-pressed={on} data-testid="avatar-option" title={t("idn.avatar.library")}
                  onClick={() => run(a.id, () => api("/me/avatar/library", { method: "POST", body: { assetId: a.id } }))}
                  style={{ padding: 0, border: on ? "3px solid var(--gold, #f5c451)" : "2px solid transparent", borderRadius: "50%", background: "none", cursor: "pointer", overflow: "hidden", display: "block", width: "100%", opacity: busy && busy !== a.id ? 0.5 : 1 }}>
                  <img src={a.url} alt="" loading="lazy" style={{ width: "100%", aspectRatio: "1", objectFit: "cover", display: "block", pointerEvents: "none" }} />
                </button>
              );
            })}
          </div>
          </div>
        )}</Async>
      </div>
    </Modal>
  );
}

// ───────── الدول ─────────
export type Country = { code: string; name: string; flag: string };
let countriesCache: { locale: string; items: Country[] } | null = null;
export function useCountries() {
  const { locale } = useI18n();
  return useAsync(async () => {
    if (countriesCache?.locale === locale) return countriesCache.items;
    const r = await api<{ items: Country[] }>("/countries", { query: { locale } });
    countriesCache = { locale, items: r.items };
    return r.items;
  }, [locale]);
}
export function CountrySelect({ value, onChange, exclude }: { value: string; onChange: (c: string) => void; exclude?: string | null }) {
  const { t } = useI18n();
  const cs = useCountries();
  const [q, setQ] = useState("");
  const list = (cs.data ?? []).filter((c) => c.code !== exclude && (!q || c.name.toLowerCase().includes(q.toLowerCase()) || c.code.toLowerCase() === q.toLowerCase()));
  return (
    <div className="stack-1">
      <input className="input" placeholder={t("idn.country.search")} value={q} onChange={(e) => setQ(e.target.value)} data-testid="country-search" />
      <select className="input" size={6} value={value} onChange={(e) => onChange(e.target.value)} data-testid="country-select">
        {list.map((c) => <option key={c.code} value={c.code}>{c.flag} {c.name}</option>)}
      </select>
    </div>
  );
}

type CountryInfo = { country: string | null; source: string | null; name: string | null; requests: Array<{ id: string; toCountry: string; fromCountry: string | null; reason: string; status: string; reviewNote: string | null; createdAt: string; decidedAt: string | null }> };
export function CountryCard() {
  const { t, locale } = useI18n();
  const toast = useToast();
  const s = useAsync(() => api<CountryInfo>("/me/country"), []);
  const cs = useCountries();
  const [open, setOpen] = useState(false);
  const [to, setTo] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const nameOf = (c: string | null) => (c ? cs.data?.find((x) => x.code === c) : null);
  const submit = async () => {
    setBusy(true);
    try { await api("/me/country-requests", { body: { toCountry: to, reason: reason.trim() } }); toast(t("idn.country.sent")); setOpen(false); setReason(""); s.reload(); }
    catch (x) { toast(errorText(x, t)); } finally { setBusy(false); }
  };
  const detect = async () => {
    try { await api("/me/country/detect", { body: { deviceRegion: deviceRegion() } }); s.reload(); } catch (x) { toast(errorText(x, t)); }
  };
  return (
    <div className="card stack" data-testid="country-card">
      <h2 className="h3">{t("idn.country.title")}</h2>
      <Async s={s}>{(d) => {
        const c = nameOf(d.country);
        const pending = d.requests.find((r) => r.status === "pending");
        return (
          <>
            <div className="row between">
              <span className="small muted">{t("idn.country.current")}</span>
              <strong data-testid="country-current">{c ? `${c.flag} ${c.name}` : d.name ?? t("idn.country.none")}</strong>
            </div>
            {d.source && <span className="xs faint">{t(`idn.country.source.${d.source}`)}</span>}
            <span className="xs muted">{t("idn.country.hint")}</span>
            {!d.country && <button className="btn btn-ghost btn-sm" style={{ justifySelf: "start" }} onClick={detect}>{t("idn.country.detect")}</button>}
            {d.country && !pending && !open && <button className="btn btn-ghost btn-sm" style={{ justifySelf: "start" }} onClick={() => setOpen(true)} data-testid="country-request-open"><Icon name="globe" size={16} /> {t("idn.country.request")}</button>}
            {open && (
              <div className="stack" style={{ borderTop: "1px solid var(--border)", paddingTop: 12 }}>
                <Field label={t("idn.country.newCountry")}><CountrySelect value={to} onChange={setTo} exclude={d.country} /></Field>
                <Field label={t("idn.country.reason")} hint={t("idn.country.reasonHint")}><textarea className="textarea" maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} data-testid="country-reason" /></Field>
                <div className="row" style={{ gap: 8 }}>
                  <button className="btn btn-ghost" onClick={() => setOpen(false)}>{t("common.cancel")}</button>
                  <button className="btn btn-primary" disabled={busy || !to || reason.trim().length < 10} onClick={submit} data-testid="country-request-send">{t("idn.country.submit")}</button>
                </div>
              </div>
            )}
            {d.requests.length > 0 && (
              <div className="stack-1">
                <span className="small muted">{t("idn.country.history")}</span>
                {d.requests.map((r) => (
                  <div key={r.id} className="row between small" data-testid="country-request" style={{ gap: 8, flexWrap: "wrap" }}>
                    <span>{nameOf(r.fromCountry)?.flag ?? "—"} → {nameOf(r.toCountry)?.flag} {nameOf(r.toCountry)?.name ?? r.toCountry} · <span className="faint">{fmtDate(r.createdAt, locale)}</span></span>
                    <span className="row" style={{ gap: 6 }}>
                      <span className={`badge ${r.status === "approved" ? "badge-success" : r.status === "rejected" ? "badge-danger" : "badge-purple"}`} data-testid="country-request-status">{t(`idn.country.status.${r.status}`)}</span>
                      {r.status === "pending" && <button className="btn btn-ghost btn-sm" onClick={async () => { await api(`/me/country-requests/${r.id}`, { method: "DELETE" }).catch(() => {}); s.reload(); }}>{t("idn.country.cancel")}</button>}
                    </span>
                    {r.reviewNote && <span className="xs faint" style={{ width: "100%" }}>{t("idn.country.note")}: {r.reviewNote}</span>}
                  </div>
                ))}
              </div>
            )}
          </>
        );
      }}</Async>
    </div>
  );
}

export function GenderCard() {
  const { t, locale } = useI18n();
  const { user, reload } = useAuth();
  const toast = useToast();
  const g = (user as { gender?: Gender | null } | null)?.gender ?? null;
  const save = async (v: Gender) => {
    try { await api("/me/gender", { method: "PATCH", body: { gender: v } }); await reload(); toast(t("idn.gender.saved")); }
    catch (x) {
      const nextAt = (x as { details?: { nextAt?: string } }).details?.nextAt;
      toast(nextAt ? t("idn.gender.cooldown", { date: fmtDate(nextAt, locale) }) : errorText(x, t));
    }
  };
  return (
    <div className="card stack-1" data-testid="gender-card">
      <h2 className="h3">{t("idn.gender.title")}</h2>
      <GenderPicker value={g} onChange={save} name="settings-gender" />
      <span className="xs faint">{t("idn.gender.hint")}</span>
    </div>
  );
}

export type FeedScope = { local: boolean; regional: boolean; global: boolean; language: boolean };
export function FeedScopeCard({ value, onSave }: { value: FeedScope; onSave: (v: FeedScope) => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const set = (k: keyof FeedScope, on: boolean) => {
    const next = { ...value, [k]: on };
    if (!next.local && !next.regional && !next.global) { toast(t("idn.feed.atLeastOne")); return; }
    onSave(next);
  };
  return (
    <div className="card stack-1" data-testid="feed-scope">
      <h2 className="h3">{t("idn.feed.title")}</h2>
      <span className="xs faint">{t("idn.feed.hint")}</span>
      {(["local", "regional", "global", "language"] as const).map((k) => (
        <label key={k} className="row between setting-row">
          <span><span>{t(`idn.feed.${k}`)}</span><span className="xs faint" style={{ display: "block" }}>{t(`idn.feed.${k}Hint`)}</span></span>
          <input type="checkbox" className="switch" checked={value[k]} onChange={(e) => set(k, e.target.checked)} data-testid={`scope-${k}`} />
        </label>
      ))}
    </div>
  );
}

// ───────── أصدقاء قد تعرفهم ─────────
type Sug = { id: string; username: string; displayName: string; avatarUrl: string | null; verifiedType: string | null; country: string | null; countryName: string | null; reason: string; mutualCount: number; mutuals: Array<{ id: string; displayName: string; avatarUrl: string | null }>; friendPending: boolean; isPrivate: boolean };
const flag = (c: string | null) => (c ? c.toUpperCase().replace(/./g, (ch) => String.fromCodePoint(127397 + ch.charCodeAt(0))) : "");
export function PeopleYouMayKnow({ limit = 12, withScope = true }: { limit?: number; withScope?: boolean }) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const [scope, setScope] = useState<"all" | "local" | "international">("all");
  const s = useAsync(() => api<{ items: Sug[] }>("/suggestions/people", { query: { scope, limit: String(limit), locale } }), [scope, locale]);
  const [state, setState] = useState<Record<string, "followed" | "requested" | "hidden">>({});
  const act = async (id: string, kind: "follow" | "friend" | "hide") => {
    try {
      if (kind === "follow") { await api(`/users/${id}/follow`, { method: "POST" }); setState((x) => ({ ...x, [id]: "followed" })); }
      else if (kind === "friend") { await api(`/friends/${id}/request`, { method: "POST" }); setState((x) => ({ ...x, [id]: "requested" })); }
      else { await api(`/suggestions/${id}/dismiss`, { method: "POST" }); setState((x) => ({ ...x, [id]: "hidden" })); toast(t("idn.sugg.hidden")); }
    } catch (x) { toast(errorText(x, t)); }
  };
  return (
    <section className="stack" data-testid="pymk">
      <div className="row between"><h2 className="h3">{t("idn.sugg.title")}</h2></div>
      {withScope && <Tabs value={scope} onChange={setScope} items={[["all", t("idn.sugg.scope.all")], ["local", t("idn.sugg.scope.local")], ["international", t("idn.sugg.scope.international")]]} />}
      <Async s={s} empty={(d) => d.items.filter((x) => state[x.id] !== "hidden").length === 0}>{(d) => (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(min(150px, 42vw), 1fr))", gap: 10 }}>
          {d.items.filter((x) => state[x.id] !== "hidden").map((u) => (
            <div key={u.id} className="card stack-1" style={{ alignItems: "center", textAlign: "center", padding: "14px 8px 10px", position: "relative", minWidth: 0 }} data-testid="pymk-card">
              <button type="button" className="icon-btn" aria-label={t("idn.sugg.hide")} title={t("idn.sugg.hide")} onClick={() => act(u.id, "hide")} data-testid="pymk-hide" style={{ position: "absolute", insetInlineEnd: 6, top: 6 }}><Icon name="x" size={16} /></button>
              <Link to={`/u/${u.username}`}><Avatar src={u.avatarUrl} name={u.displayName} size={64} userId={u.id} /></Link>
              <Link to={`/u/${u.username}`} className="small ellipsis" style={{ fontWeight: 700, maxWidth: "100%" }}>{u.displayName} <Verified type={u.verifiedType} /></Link>
              <span className="xs muted ellipsis" dir="ltr" style={{ maxWidth: "100%" }}>@{u.username}</span>
              {u.country && <span className="xs" data-testid="pymk-country">{flag(u.country)} {u.countryName}</span>}
              <span className="xs faint" data-testid="pymk-reason">{u.mutualCount > 0 ? t("idn.sugg.mutual", { n: u.mutualCount }) : t(`idn.sugg.reasons.${u.reason}`)}</span>
              {u.mutuals.length > 0 && <span className="row" style={{ gap: 0 }}>{u.mutuals.map((m) => <span key={m.id} style={{ marginInlineStart: -6 }}><Avatar src={m.avatarUrl} name={m.displayName} size={20} /></span>)}</span>}
              <div className="row" style={{ gap: 6, marginTop: 4, flexWrap: "wrap", justifyContent: "center" }}>
                <button className="btn btn-primary btn-sm" disabled={state[u.id] === "followed"} onClick={() => act(u.id, "follow")} data-testid="pymk-follow">{state[u.id] === "followed" ? "✓" : t("idn.sugg.follow")}</button>
                <button className="btn btn-ghost btn-sm" disabled={state[u.id] === "requested" || u.friendPending} onClick={() => act(u.id, "friend")} data-testid="pymk-friend">{state[u.id] === "requested" || u.friendPending ? t("idn.sugg.requested") : t("idn.sugg.addFriend")}</button>
              </div>
            </div>
          ))}
        </div>
      )}</Async>
      {s.data && s.data.items.filter((x) => state[x.id] !== "hidden").length === 0 && <Empty icon="users" title={t("idn.sugg.empty")} />}
    </section>
  );
}

// ───────── صور حالات الحساب ─────────
export type AccountStateKey = "closed" | "deleted" | "banned" | "disabled" | "private" | "blocked" | "review" | "suspended" | "locked" | "restricted" | "session_expired" | "access_denied";
let statusCache: Promise<Record<string, string>> | null = null;
const statusImages = () => (statusCache ??= api<{ items: Record<string, string> }>("/account-status-assets").then((r) => r.items).catch(() => { statusCache = null; return {} as Record<string, string>; }));
export function AccountState({ state, until, action, compact }: { state: AccountStateKey; until?: string | null; action?: React.ReactNode; compact?: boolean }) {
  const { t, locale } = useI18n();
  const [src, setSrc] = useState<string | null>(null);
  // صورة الإدارة إن وُجدت، وإلا الصورة المضمّنة في الخادم (حتى لو تعذّر جلب القائمة)
  useEffect(() => { let on = true; void statusImages().then((m) => on && setSrc(m[state] ?? `${API_BASE}/static/account-status/${state}.webp`)); return () => { on = false; }; }, [state]);
  const size = compact ? 140 : 200;
  return (
    <div className="stack" style={{ alignItems: "center", textAlign: "center", padding: compact ? 12 : 24 }} data-testid="account-state" data-state={state} role="status">
      {src ? <img src={src} alt="" width={size} height={size} style={{ borderRadius: 24, boxShadow: "0 12px 40px rgba(124,58,237,.35)" }} /> : <div style={{ width: size, height: size }} />}
      <h2 className="h3">{t(`idn.state.${state}.t`)}</h2>
      <p className="small muted" style={{ maxWidth: 360 }}>{t(`idn.state.${state}.d`)}</p>
      {until && <span className="xs faint">{t("idn.state.until", { date: fmtDate(until, locale) })}</span>}
      {action}
    </div>
  );
}
/** رمز خطأ من الخادم → حالة حساب لها صورة */
export function stateFromError(code: string | undefined | null): AccountStateKey | null {
  switch (code) {
    case "account_banned": return "banned";
    case "account_suspended": return "suspended";
    case "account_deleted": return "deleted";
    case "account_locked": case "too_many_attempts": return "locked";
    case "blocked": return "blocked";
    case "forbidden": case "missing_permission": return "access_denied";
    default: return null;
  }
}
