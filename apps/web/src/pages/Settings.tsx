import { useEffect, useRef, useState } from "react";
import { NOTIF_PREFS } from "@whsto/i18n";
import { useNavigate } from "react-router-dom";
import { api, upload } from "../lib/api";
import { CountryCard, FeedScopeCard, GenderCard, type FeedScope } from "../components/Identity";
import { useAuth } from "../lib/auth";
import { errorText } from "../lib/errors";
import { LOCALES, useI18n, type Locale } from "../lib/i18n";
import { getAppearance, setAppearance, type AppearancePref } from "../lib/theme";
import { setMotionPref, useMotion } from "../lib/motion";
import { fmtDate } from "../lib/format";
import { MESSAGE_TONES, RINGTONES, playSound, setTonePrefs, type MessageTone, type Ringtone } from "../lib/tones";
import { Async, Field, Tabs, Verified, useAsync, useToast } from "../components/ui";
import { txt, typeOf, useVerificationTypes } from "../lib/verification";
import { waitReady } from "../components/Composer";
import { Icon } from "../components/Icon";
import { UsernameCard } from "../components/UsernameCard";
import { ChatLockSettings } from "../components/chat/Collab";

type S = { showOnline: boolean; showLastSeen: boolean; readReceipts: boolean; messagesFrom: string; personalization: boolean; sensitiveContentFilter: boolean; shareFriendActivity: boolean; adPersonalization: boolean; notificationPrefs: Record<string, boolean>; feedScope: FeedScope; suggestNotifications: boolean; ringtone: Ringtone; messageTone: MessageTone; vibrate: boolean; showTyping?: boolean; presenceStatus?: "auto" | "busy" | "dnd" | "calls"; presenceText?: string | null; presenceUntil?: string | null; defaultDisappearingSeconds?: number | null };

/** حالتي: تلقائي/مشغول/عدم الإزعاج مع نص ومدة اختياريين */
function StatusCard({ v, onSaved }: { v: S; onSaved: (x: Partial<S>) => void }) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const live = !v.presenceUntil || new Date(v.presenceUntil).getTime() > Date.now();
  const [mode, setMode] = useState<"auto" | "busy" | "dnd" | "calls">(live ? v.presenceStatus ?? "auto" : "auto");
  const [text, setText] = useState(live ? v.presenceText ?? "" : "");
  const [mins, setMins] = useState<number>(0);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      const r = await api<{ settings: S }>("/me/settings", { method: "PATCH", body: { presenceStatus: mode, presenceText: text.trim() || null, presenceMinutes: mode === "auto" && !text.trim() ? null : mins || null } });
      onSaved(r.settings); toast(t("common.saved"));
    } catch (x) { toast(errorText(x, t)); } finally { setBusy(false); }
  };
  return (
    <div className="card stack-1" data-testid="status-card" style={{ gap: 10 }}>
      <b>{t("tools.status")}</b>
      <p className="small muted">{t("tools.statusHint")}</p>
      <div className="chip-row" role="radiogroup" aria-label={t("tools.status")} data-testid="status-mode" style={{ flexWrap: "wrap", overflow: "visible", marginBottom: 0 }}>
        {(["auto", "calls", "busy", "dnd"] as const).map((k) => <button key={k} type="button" role="radio" aria-checked={mode === k} className={`chip ${mode === k ? "active" : ""}`} onClick={() => setMode(k)}>{t(`tools.${k}`)}</button>)}
      </div>
      <input className="input" data-testid="status-text" maxLength={80} value={text} onChange={(e) => setText(e.target.value)} placeholder={t("tools.statusText")} aria-label={t("tools.statusText")} />
      <div className="chip-row" role="radiogroup" aria-label={t("tools.statusFor")} data-testid="status-for" style={{ flexWrap: "wrap", overflow: "visible", marginBottom: 0 }}>
        {([[0, "tools.untilChange"], [60, "tools.h1"], [480, "tools.h8"], [1440, "tools.h24"]] as Array<[number, string]>).map(([m, k]) => <button key={m} type="button" role="radio" aria-checked={mins === m} className={`chip ${mins === m ? "active" : ""}`} onClick={() => setMins(m)}>{t(k)}</button>)}
      </div>
      {live && v.presenceUntil && (v.presenceStatus !== "auto" || v.presenceText) && <small className="muted">⏱ {t("tools.statusUntil", { t: fmtDate(v.presenceUntil, locale) })}</small>}
      <button type="button" className="btn btn-primary" data-testid="status-save" disabled={busy} onClick={() => void save()}>{t("tools.saveStatus")}</button>
    </div>
  );
}

export default function Settings() {
  const { t } = useI18n();
  const [tab, setTab] = useState<"account" | "security" | "privacy" | "notifications" | "verification" | "danger">("account");
  return (
    <main className="page">
      <div className="page-head"><h1 className="h2">{t("settings.title")}</h1></div>
      <Tabs value={tab} onChange={setTab} items={[["account", t("settings.account")], ["security", t("settings.security")], ["privacy", t("settings.privacy")], ["notifications", t("settings.notifications")], ["verification", t("settings.verification")], ["danger", t("settings.danger")]]} />
      {tab === "account" && <Account />}
      {tab === "security" && <Security />}
      {(tab === "privacy" || tab === "notifications") && <Prefs section={tab} />}
      {tab === "verification" && <Verification />}
      {tab === "danger" && <Danger />}
    </main>
  );
}

function Toggle({ label, checked, onChange, hint }: { label: string; checked: boolean; onChange: (v: boolean) => void; hint?: string }) {
  return <label className="row between setting-row"><span><span>{label}</span>{hint && <span className="xs faint" style={{ display: "block" }}>{hint}</span>}</span><input type="checkbox" className="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} /></label>;
}

function Account() {
  const { t, locale, setLocale } = useI18n();
  const { user, reload } = useAuth();
  const toast = useToast();
  const setPrivate = async (v: boolean) => { try { await api("/me/profile", { method: "PATCH", body: { isPrivate: v } }); await reload(); toast(t("common.saved")); } catch (x) { toast(errorText(x, t)); } };
  const [appearance, setAppearanceState] = useState<AppearancePref>(getAppearance);
  const pickAppearance = (p: AppearancePref) => { setAppearance(p); setAppearanceState(p); };
  const motion = useMotion();
  const setLang = async (l: Locale) => { setLocale(l); await api("/me/profile", { method: "PATCH", body: { locale: l } }).catch(() => {}); };
  const exportData = async () => {
    try {
      const data = await api("/me/export");
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
      a.download = `whsto-export-${new Date().toISOString().slice(0, 10)}.json`;
      a.click(); URL.revokeObjectURL(a.href);
    } catch (x) { toast(errorText(x, t)); }
  };
  return (
    <div className="stack">
    <UsernameCard />
    <div className="card stack">
      <div className="row between small"><span>{t("auth.email")}</span><span dir="ltr" className="muted">{user?.email ?? "—"}</span></div>
      <div className="row between small"><span>{t("auth.phone")}</span><span dir="ltr" className="muted">{user?.phone ?? "—"}</span></div>
      <div className="stack-1">
        <span className="small muted">{t("appearance.title")}</span>
        <div className="row wrap" role="radiogroup" aria-label={t("appearance.title")}>
          {(["dark", "light", "system"] as const).map((p) => <button key={p} type="button" role="radio" aria-checked={appearance === p} className={`chip${appearance === p ? " active" : ""}`} onClick={() => pickAppearance(p)}>{t(`appearance.${p}`)}</button>)}
        </div>
      </div>
      {/* الحركة: نفس خيار التطبيق — حسب إعداد الجهاز أو مخففة (يُحفظ في هذا المتصفح) */}
      <div className="stack-1">
        <span className="small muted">{t("appearance.motion")}</span>
        <div className="row wrap" role="radiogroup" aria-label={t("appearance.motion")}>
          {([["system", "motionSystem"], ["reduced", "motionReduced"]] as const).map(([p, k]) => <button key={p} type="button" role="radio" aria-checked={motion.pref === p} className={`chip${motion.pref === p ? " active" : ""}`} onClick={() => setMotionPref(p)}>{t(`appearance.${k}`)}</button>)}
        </div>
        <span className="xs faint" aria-live="polite">{motion.system ? t("appearance.motionSystemOn") : t("appearance.motionHint")}</span>
      </div>
      <Field label={t("common.language")}><select className="input" value={locale} onChange={(e) => setLang(e.target.value as Locale)}>{LOCALES.map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}</select></Field>
      <Toggle label={t("settings.privateAccount")} checked={!!user?.isPrivate} onChange={setPrivate} />
      <button className="btn btn-ghost" style={{ justifySelf: "start" }} onClick={exportData}>{t("settings.exportData")}</button>
    </div>
    <GenderCard />
    <CountryCard />
    </div>
  );
}

function Security() {
  const { t, locale } = useI18n();
  const { user, reload, logout } = useAuth();
  const toast = useToast();
  const sessions = useAsync(() => api<{ items: Array<{ id: string; deviceName: string | null; userAgent: string | null; ip: string | null; lastUsedAt: string; current: boolean }> }>("/auth/sessions"), []);
  const [pw, setPw] = useState({ currentPassword: "", newPassword: "" });
  const [pwErr, setPwErr] = useState<string | null>(null);
  const [setup, setSetup] = useState<{ secret: string; otpauthUrl: string } | null>(null);
  const [code, setCode] = useState("");
  const [disablePw, setDisablePw] = useState("");
  const [recovery, setRecovery] = useState<string[] | null>(null);
  const [tfaErr, setTfaErr] = useState<string | null>(null);
  const changePw = async (e: React.FormEvent) => {
    e.preventDefault(); setPwErr(null);
    if (pw.newPassword.length < 8) return setPwErr(t("auth.passwordHint"));
    try { await api("/auth/password/change", { body: { currentPassword: pw.currentPassword || undefined, newPassword: pw.newPassword } }); setPw({ currentPassword: "", newPassword: "" }); toast(t("common.saved")); }
    catch (x) { setPwErr(errorText(x, t)); }
  };
  const start2fa = async () => { setTfaErr(null); try { setSetup(await api("/auth/2fa/setup", { body: {} })); } catch (x) { setTfaErr(errorText(x, t)); } };
  const enable2fa = async () => { setTfaErr(null); try { const r = await api<{ recoveryCodes: string[] }>("/auth/2fa/enable", { body: { code } }); setRecovery(r.recoveryCodes); setSetup(null); setCode(""); reload(); } catch (x) { setTfaErr(errorText(x, t)); } };
  const disable2fa = async () => { setTfaErr(null); try { await api("/auth/2fa/disable", { body: { password: disablePw, code } }); setCode(""); setDisablePw(""); reload(); toast(t("common.saved")); } catch (x) { setTfaErr(errorText(x, t)); } };
  const revoke = async (id: string) => { await api(`/auth/sessions/${id}`, { method: "DELETE" }).catch((x) => toast(errorText(x, t))); sessions.reload(); };
  const logoutAll = async () => { if (!confirm(t("settings.logoutAll") + "؟")) return; await api("/auth/logout-all", { body: { keepCurrent: false } }).catch(() => {}); await logout(); };
  return (
    <div className="stack">
      <form className="card stack" onSubmit={changePw}>
        <h2 className="h3">{t("settings.changePassword")}</h2>
        {user?.hasPassword && <Field label={t("settings.currentPassword")}><input className="input" type="password" autoComplete="current-password" value={pw.currentPassword} onChange={(e) => setPw({ ...pw, currentPassword: e.target.value })} /></Field>}
        <Field label={t("auth.newPassword")} error={pwErr} hint={t("auth.passwordHint")}><input className="input" type="password" autoComplete="new-password" value={pw.newPassword} onChange={(e) => setPw({ ...pw, newPassword: e.target.value })} /></Field>
        <button className="btn btn-primary" style={{ justifySelf: "start" }}>{t("common.save")}</button>
      </form>
      <div className="card stack">
        <h2 className="h3">{t("settings.twofa")}</h2>
        {recovery && <div className="alert alert-success stack-1"><b>{t("settings.recoveryCodes")}</b><code dir="ltr" style={{ whiteSpace: "pre-wrap" }}>{recovery.join("\n")}</code></div>}
        {user?.totpEnabled ? (
          <>
            <span className="badge badge-success" style={{ justifySelf: "start" }}>{t("settings.twofaOn")}</span>
            <div className="grid-2" style={{ gridTemplateColumns: "1fr 1fr" }}>
              <Field label={t("auth.password")}><input className="input" type="password" value={disablePw} onChange={(e) => setDisablePw(e.target.value)} /></Field>
              <Field label={t("auth.code")}><input className="input" dir="ltr" inputMode="numeric" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} /></Field>
            </div>
            <button className="btn btn-danger btn-sm" style={{ justifySelf: "start" }} onClick={disable2fa} disabled={code.length !== 6}>{t("settings.disable2fa")}</button>
          </>
        ) : setup ? (
          <>
            <p className="small">{t("settings.scanQr")}</p>
            <code dir="ltr" className="card" style={{ wordBreak: "break-all" }}>{setup.secret}</code>
            <a className="small" href={setup.otpauthUrl}>{t("settings.openAuthenticator")}</a>
            <Field label={t("auth.code")}><input className="input" dir="ltr" inputMode="numeric" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} /></Field>
            <button className="btn btn-primary btn-sm" style={{ justifySelf: "start" }} onClick={enable2fa} disabled={code.length !== 6}>{t("settings.enable2fa")}</button>
          </>
        ) : <button className="btn btn-primary btn-sm" style={{ justifySelf: "start" }} onClick={start2fa}>{t("settings.enable2fa")}</button>}
        {tfaErr && <div className="alert alert-error">{tfaErr}</div>}
      </div>
      <div className="card stack">
        <div className="row between"><h2 className="h3">{t("settings.sessions")}</h2><button className="btn btn-ghost btn-sm" onClick={logoutAll}>{t("settings.logoutAll")}</button></div>
        <Async s={sessions}>{(d) => <div className="stack-1">{d.items.map((x) => (
          <div key={x.id} className="row between small setting-row">
            <div className="grow"><b>{x.deviceName || (x.userAgent ?? "").slice(0, 60) || "—"}</b> {x.current && <span className="badge badge-success">{t("settings.current")}</span>}<div className="xs faint" dir="ltr">{x.ip ?? ""} · {fmtDate(x.lastUsedAt, locale)}</div></div>
            {!x.current && <button className="btn btn-ghost btn-sm" onClick={() => revoke(x.id)}>{t("settings.revoke")}</button>}
          </div>
        ))}</div>}</Async>
      </div>
    </div>
  );
}

function Prefs({ section }: { section: "privacy" | "notifications" }) {
  const { t } = useI18n();
  const toast = useToast();
  const s = useAsync(() => api<{ settings: S }>("/me/settings"), []);
  const save = async (patch: Partial<S>) => {
    const prev = s.data;
    if (prev) s.setData({ settings: { ...prev.settings, ...patch } });
    try { await api("/me/settings", { method: "PATCH", body: patch }); } catch (x) { s.setData(prev); toast(errorText(x, t)); }
  };
  return <Async s={s}>{({ settings: v }) => section === "privacy" ? (
    <div className="stack">
    <StatusCard v={v} onSaved={(x) => s.setData({ settings: { ...v, ...x } })} />
    {v.feedScope && <FeedScopeCard value={v.feedScope} onSave={(x) => save({ feedScope: x })} />}
    <div className="card stack-1">
      <Toggle label={t("settings.showOnline")} checked={v.showOnline} onChange={(x) => save({ showOnline: x })} />
      <Toggle label={t("settings.showLastSeen")} checked={v.showLastSeen} onChange={(x) => save({ showLastSeen: x })} />
      <Toggle label={t("settings.readReceipts")} checked={v.readReceipts} onChange={(x) => save({ readReceipts: x })} />
      <Toggle label={t("tools.showTyping")} hint={t("tools.showTypingHint")} checked={v.showTyping !== false} onChange={(x) => save({ showTyping: x })} />
      <Toggle label={t("settings.personalization")} checked={v.personalization} onChange={(x) => save({ personalization: x })} hint={t("settings.personalizationHint")} />
      <Toggle label={t("settings.adPersonalization")} checked={v.adPersonalization} onChange={(x) => save({ adPersonalization: x })} />
      <Toggle label={t("settings.sensitiveFilter")} checked={v.sensitiveContentFilter} onChange={(x) => save({ sensitiveContentFilter: x })} />
      <Toggle label={t("settings.shareActivity")} checked={v.shareFriendActivity} onChange={(x) => save({ shareFriendActivity: x })} />
      <Field label={t("settings.whoCanMessage")}>
        <select className="input" value={v.messagesFrom} onChange={(e) => save({ messagesFrom: e.target.value })}>
          {["everyone", "following", "friends", "none"].map((k) => <option key={k} value={k}>{t(`settings.msgFrom.${k}`)}</option>)}
        </select>
      </Field>
    </div>
    <div className="card stack-1" data-testid="def-ttl">
      <b>{t("tools.defTtl")}</b>
      <span className="xs muted">{t("tools.defTtlHint")}</span>
      <div className="chip-row" style={{ marginBottom: 0 }}>
        {([[0, "dOff"], [3600, "dHour"], [86400, "dDay"], [604800, "dWeek"]] as const).map(([sec, k]) => (
          <button key={sec} type="button" className={`chip ${(v.defaultDisappearingSeconds ?? 0) === sec ? "active" : ""}`} aria-pressed={(v.defaultDisappearingSeconds ?? 0) === sec}
            onClick={() => save({ defaultDisappearingSeconds: sec || null })} data-testid={`def-ttl-${sec}`}>{t(`chat.${k}`)}</button>))}
      </div>
    </div>
    <div className="card"><ChatLockSettings /></div>
    </div>
  ) : (
    <div className="stack">
    <SoundPrefs v={v} save={save} />
    <div className="card stack-1">
      <Toggle label={t("idn.sugg.notify")} hint={t("idn.sugg.notifyHint")} checked={v.suggestNotifications !== false} onChange={(x) => save({ suggestNotifications: x })} />
      {NOTIF_PREFS.map(({ category: k, label }) => <Toggle key={k} label={t(`settings.notif.${label}`)} checked={v.notificationPrefs[k] !== false} onChange={(x) => save({ notificationPrefs: { ...v.notificationPrefs, [k]: x } })} />)}
    </div>
    </div>
  )}</Async>;
}

/** الأصوات: نغمة المكالمات ونغمة الرسائل مع تجربة فورية، والاهتزاز */
function SoundPrefs({ v, save }: { v: S; save: (p: Partial<S>) => void }) {
  const { t } = useI18n();
  const [playing, setPlaying] = useState<string | null>(null);
  const h = useRef<{ stop: () => void } | null>(null);
  useEffect(() => () => h.current?.stop(), []);
  const preview = (key: string, start: () => { stop: () => void }) => {
    h.current?.stop(); h.current = null;
    if (playing === key) { setPlaying(null); return; }
    h.current = start(); setPlaying(key);
    setTimeout(() => setPlaying((p) => (p === key ? null : p)), 3200);
  };
  const set = (p: Partial<S>) => { setTonePrefs(p); save(p); };
  return (
    <div className="card stack-1" data-testid="sound-prefs">
      <h3 className="h3">{t("chat.sounds")}</h3>
      <Field label={t("chat.ringtone")}>
        <div className="row">
          <select className="input grow" value={v.ringtone} onChange={(e) => set({ ringtone: e.target.value as Ringtone })} data-testid="ringtone">
            {RINGTONES.map((k) => <option key={k} value={k}>{t(`chat.ring_${k}`)}</option>)}
          </select>
          <button type="button" className="btn btn-sm" disabled={v.ringtone === "silent"} onClick={() => preview("ring", () => { const x = playSound(`ring-${v.ringtone}`); const tm = setTimeout(() => x.stop(), 3000); return { stop: () => { clearTimeout(tm); x.stop(); } }; })}>
            <Icon name={playing === "ring" ? "pause" : "play"} size={14} /> {playing === "ring" ? t("chat.stopTone") : t("chat.previewTone")}
          </button>
        </div>
      </Field>
      <Field label={t("chat.messageTone")}>
        <div className="row">
          <select className="input grow" value={v.messageTone} onChange={(e) => set({ messageTone: e.target.value as MessageTone })} data-testid="message-tone">
            {MESSAGE_TONES.map((k) => <option key={k} value={k}>{t(`chat.tone_${k}`)}</option>)}
          </select>
          <button type="button" className="btn btn-sm" disabled={v.messageTone === "none"} onClick={() => preview("msg", () => playSound(`msg-${v.messageTone}`))}>
            <Icon name="play" size={14} /> {t("chat.previewTone")}
          </button>
        </div>
      </Field>
      <Toggle label={t("chat.vibrate")} checked={v.vibrate} onChange={(x) => set({ vibrate: x })} />
    </div>
  );
}

function Verification() {
  const { t, locale } = useI18n();
  const s = useAsync(() => api<{ items: Array<{ id: string; category: string; status: string; createdAt: string; decisionReason?: string | null }>; current: { type: string; since: string | null; until: string | null } | null }>("/verification/me"), []);
  const types = useVerificationTypes().filter((x) => x.requestable);
  const [f, setF] = useState({ category: "creator", legalName: "", country: "", links: "", notes: "" });
  const sel = typeOf(f.category);
  const [docs, setDocs] = useState<File[]>([]);
  const [kind, setKind] = useState("id_card");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const open = s.data?.items.find((r) => ["pending", "needs_info"].includes(r.status));
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setErr(null);
    if (f.legalName.trim().length < 2 || !/^[A-Za-z]{2}$/.test(f.country) || docs.length === 0) return setErr(t("errors.validation_error"));
    setBusy(true);
    try {
      const documents = [];
      for (const file of docs.slice(0, 6)) { const m = await upload(file, { purpose: "verification", private: "true" }); await waitReady(m.media.id); documents.push({ mediaId: m.media.id, kind }); }
      await api("/verification", { body: { category: f.category, legalName: f.legalName.trim(), country: f.country.toUpperCase(), links: f.links.split(/\s+/).filter(Boolean), notes: f.notes, documents } });
      s.reload();
    } catch (x) { setErr(errorText(x, t)); } finally { setBusy(false); }
  };
  return (
    <div className="stack">
      <div className="alert alert-info">{t("settings.verificationNote")}</div>
      <Async s={s}>{(d) => <>
        {d.current && <div className="card row" data-testid="verif-current" style={{ gap: 10 }}><Verified type={d.current.type} size={28} /><div className="stack" style={{ gap: 2 }}><span className="bold">{txt(typeOf(d.current.type)?.name, locale) || d.current.type}</span><span className="small muted">{d.current.since && t("verif.since", { date: fmtDate(d.current.since, locale) })}{d.current.until ? ` · ${t("verif.until", { date: fmtDate(d.current.until, locale) })}` : ` · ${t("verif.permanent")}`}</span></div></div>}
        {d.items.map((r) => <div key={r.id} className="card row between small"><span>{txt(typeOf(r.category)?.name, locale) || r.category} · {fmtDate(r.createdAt, locale)}</span><span className="badge">{t(`settings.verStatus.${r.status}`)}</span>{r.decisionReason && ["rejected", "needs_info"].includes(r.status) && <span className="muted small" style={{ flexBasis: "100%" }}>{r.decisionReason}</span>}</div>)}
      </>}</Async>
      {!open && !s.data?.current && (
        <form className="card stack" onSubmit={submit}>
          <Field label={t("settings.verCategory")}><select className="input" data-testid="verif-category" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>{types.map((k) => <option key={k.key} value={k.key}>{txt(k.name, locale)}</option>)}</select></Field>
          {sel && <div className="row" style={{ gap: 10, alignItems: "flex-start" }} data-testid="verif-type-info"><Verified type={sel.key} size={26} /><div className="stack small" style={{ gap: 4 }}><span>{txt(sel.description, locale)}</span><span className="muted"><b>{t("verif.requirements")}:</b> {txt(sel.requirements, locale)}</span></div></div>}
          <Field label={t("settings.legalName")}><input className="input" maxLength={140} value={f.legalName} onChange={(e) => setF({ ...f, legalName: e.target.value })} /></Field>
          <Field label={t("ads.country")}><input className="input" dir="ltr" maxLength={2} placeholder="DZ" value={f.country} onChange={(e) => setF({ ...f, country: e.target.value })} /></Field>
          <Field label={t("settings.links")} hint={t("common.optional")}><textarea className="textarea" dir="ltr" value={f.links} onChange={(e) => setF({ ...f, links: e.target.value })} /></Field>
          <Field label={t("settings.documents")} hint={t("settings.documentsHint")}>
            <select className="input" value={kind} onChange={(e) => setKind(e.target.value)}>{["id_card", "passport", "driver_license", "business_registration", "official_letter", "other"].map((k) => <option key={k} value={k}>{t(`settings.docKind.${k}`)}</option>)}</select>
            <input type="file" accept="image/*,application/pdf" multiple onChange={(e) => setDocs([...(e.target.files ?? [])])} />
          </Field>
          {err && <div className="alert alert-error">{err}</div>}
          <button className="btn btn-primary" style={{ justifySelf: "start" }} disabled={busy}>{busy ? t("common.loading") : t("common.send")}</button>
        </form>
      )}
    </div>
  );
}

function Danger() {
  const { t } = useI18n();
  const { user, logout } = useAuth();
  const nav = useNavigate();
  const [step, setStep] = useState<0 | 1>(0);
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const request = async () => { setErr(null); try { await api("/auth/account/delete/request", { body: {} }); setStep(1); } catch (x) { setErr(errorText(x, t)); } };
  const confirmDel = async () => {
    setErr(null);
    try { await api("/auth/account/delete", { body: { code, password: password || undefined } }); await logout(); nav("/", { replace: true }); }
    catch (x) { setErr(errorText(x, t)); }
  };
  return (
    <div className="card stack" style={{ borderColor: "var(--danger)" }}>
      <h2 className="h3">{t("settings.deleteAccount")}</h2>
      <p className="small muted">{t("settings.deleteWarn")}</p>
      {step === 0 ? <button className="btn btn-danger" style={{ justifySelf: "start" }} onClick={request}>{t("settings.deleteAccount")}</button> : (
        <>
          <p className="small">{t("settings.deleteCode")}</p>
          <Field label={t("auth.code")}><input className="input" dir="ltr" inputMode="numeric" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} /></Field>
          {user?.hasPassword && <Field label={t("auth.password")}><input className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} /></Field>}
          <button className="btn btn-danger" style={{ justifySelf: "start" }} disabled={code.length !== 6} onClick={confirmDel}>{t("common.confirm")}</button>
        </>
      )}
      {err && <div className="alert alert-error">{err}</div>}
    </div>
  );
}
