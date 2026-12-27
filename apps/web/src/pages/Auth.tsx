import { AppealForm } from "./AccountStatus";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { useI18n } from "../lib/i18n";
import { useAuth, type Me } from "../lib/auth";
import { api, ApiError } from "../lib/api";
import { AccountState, GenderPicker, deviceRegion, stateFromError, type AccountStateKey, type Gender } from "../components/Identity";
import { errorText } from "../lib/errors";
import { Field } from "../components/ui";
import { LangSelect } from "../components/Layout";
import { Aurora } from "../components/motion";
import { pub } from "../lib/base";

const device = () => `${navigator.platform || "web"} · ${navigator.userAgent.match(/(Chrome|Firefox|Safari|Edg)\/[\d.]+/)?.[0] ?? "browser"}`.slice(0, 120);

function AuthCard({ title, sub, children }: { title: string; sub: string; children: React.ReactNode }) {
  return (
    <main className="auth">
      <Aurora />
      <div className="auth-card">
        <div className="row between" style={{ marginBottom: 24 }}>
          <Link to="/" className="row" style={{ gap: 12 }}><img src={pub("/brand/whsto-icon-64.png")} alt="WHSTO" width={44} height={44} style={{ borderRadius: 12 }} /></Link>
          <LangSelect />
        </div>
        <h1 className="h2">{title}</h1>
        <p className="muted" style={{ marginTop: 4, marginBottom: 24 }}>{sub}</p>
        {children}
      </div>
    </main>
  );
}

type Session = { user: Me; accessToken: string; refreshToken: string };
export function Login() {
  const { t } = useI18n();
  const { setSession } = useAuth();
  const nav = useNavigate();
  const [sp] = useSearchParams();
  // البريد/الهاتف قد يأتي من صفحة التسجيل (حساب موجود) فيُملأ مسبقاً
  const [identifier, setId] = useState(sp.get("identifier") ?? "");
  const [password, setPw] = useState("");
  const [mfa, setMfa] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [appealOpen, setAppealOpen] = useState(false);
  const [blockedState, setBlockedState] = useState<AccountStateKey | null>(null);
  const done = (r: Session) => { setSession(r); nav(r.user.emailVerified || r.user.phoneVerified ? sp.get("next") ?? "/home" : "/verify"); };
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setErr(null); setBlockedState(null);
    try {
      if (mfa) done(await api<Session>("/auth/login/2fa", { body: { mfaToken: mfa, code: code.trim(), deviceName: device() } }));
      else {
        const r = await api<Session & { mfaRequired?: boolean; mfaToken?: string }>("/auth/login", { body: { identifier: identifier.trim(), password, deviceName: device() } });
        if (r.mfaRequired) setMfa(r.mfaToken!); else done(r);
      }
    } catch (e) { const st = stateFromError(e instanceof ApiError ? e.code : null); if (st) setBlockedState(st); else setErr(errorText(e, t)); } finally { setBusy(false); }
  };
  if (blockedState) return <AuthCard title="" sub=""><AccountState state={blockedState} compact action={<div className="stack-1" style={{ alignItems: "center" }}>
    {(blockedState === "suspended" || blockedState === "banned") && <button className="btn btn-primary btn-sm" data-testid="login-appeal" onClick={() => setAppealOpen(true)}>{t("safety.loginAppeal")}</button>}
    <button className="btn btn-ghost btn-sm" onClick={() => setBlockedState(null)}>{t("common.back")}</button>
  </div>} />{appealOpen && <AppealForm path="/auth/appeal" credentials onClose={() => setAppealOpen(false)} onSent={() => setAppealOpen(false)} />}</AuthCard>;
  if (!err && sp.get("expired")) return <AuthCard title="" sub=""><AccountState state="session_expired" compact action={<Link className="btn btn-primary btn-sm" to="/login" replace>{t("idn.state.signIn")}</Link>} /></AuthCard>;
  return (
    <AuthCard title={mfa ? t("auth.twofaTitle") : t("auth.loginTitle")} sub={mfa ? t("auth.twofaSub") : t("auth.loginSub")}>
      <form onSubmit={submit} noValidate>
        {err && <div className="alert alert-error" style={{ marginBottom: 16 }} role="alert">{err}</div>}
        {!err && sp.get("reset") && <div className="alert alert-success" style={{ marginBottom: 16 }} role="status">{t("auth.resetDone")}</div>}
        {mfa ? (
          <Field label={t("auth.code")}><input className="input otp" inputMode="text" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} maxLength={20} autoFocus required /></Field>
        ) : (<>
          <Field label={t("auth.identifier")}><input className="input" autoComplete="username" value={identifier} onChange={(e) => setId(e.target.value)} required autoFocus /></Field>
          <Field label={t("auth.password")}><input className="input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPw(e.target.value)} required /></Field>
          <div style={{ textAlign: "end", marginTop: -8, marginBottom: 16 }}><Link to="/forgot" className="small" style={{ color: "var(--link)" }}>{t("auth.forgot")}</Link></div>
        </>)}
        <button className="btn btn-primary btn-lg btn-block" disabled={busy || (mfa ? code.length < 6 : !identifier || !password)}>{busy ? t("common.loading") : mfa ? t("auth.verify") : t("auth.login")}</button>
      </form>
      <p className="muted small" style={{ textAlign: "center", marginTop: 24 }}>{t("auth.noAccount")} <Link to="/register" className="bold" style={{ color: "var(--text)" }}>{t("auth.register")}</Link></p>
    </AuthCard>
  );
}

export function Register() {
  const { t, locale } = useI18n();
  const { setSession } = useAuth();
  const nav = useNavigate();
  const [mode, setMode] = useState<"email" | "phone">("email");
  const [f, setF] = useState({ email: "", phone: "", password: "", username: "", displayName: "", birthDate: "", acceptTerms: false });
  const [gender, setGender] = useState<Gender | null>(null);
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [err, setErr] = useState<string | null>(null);
  /** حساب بهذه البيانات موجود: غير مؤكد (نوجّه لإكمال التأكيد) أو مؤكد (نوجّه لتسجيل الدخول) */
  const [existing, setExisting] = useState<"pending" | "taken" | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value });
  const contact = mode === "email" ? f.email.trim() : f.phone.replace(/\s/g, "");
  const validate = () => {
    const x: Record<string, string> = {};
    if (mode === "email" && !/^\S+@\S+\.\S+$/.test(f.email)) x.email = t("errors.validation_error");
    if (mode === "phone" && !/^\+?[1-9]\d{7,14}$/.test(f.phone.replace(/\s/g, ""))) x.phone = t("errors.validation_error");
    if (!/^(?=.*[A-Za-z])(?=.*\d).{8,}$/.test(f.password)) x.password = t("auth.passwordHint");
    if (!/^[a-zA-Z0-9_.]{3,30}$/.test(f.username)) x.username = t("auth.usernameHint");
    if (f.displayName.trim().length < 1) x.displayName = t("common.required");
    if (!f.birthDate) x.birthDate = t("common.required");
    else if ((Date.now() - new Date(f.birthDate).getTime()) / (365.25 * 864e5) < 13) x.birthDate = t("auth.errors.too_young");
    setErrs(x);
    return !Object.keys(x).length;
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setErr(null); setExisting(null);
    if (!validate()) return;
    setBusy(true);
    try {
      const r = await api<Session & { resumed?: boolean }>("/auth/register", { body: { ...(mode === "email" ? { email: f.email.trim() } : { phone: f.phone.replace(/\s/g, "") }), password: f.password, username: f.username.trim(), displayName: f.displayName.trim(), birthDate: f.birthDate, acceptTerms: f.acceptTerms, locale, ...(gender ? { gender } : {}), deviceRegion: deviceRegion() } });
      // حساب سابق غير مؤكد بنفس البيانات: نكمل تأكيده بدل إنشاء حساب مكرر
      setSession(r); nav(r.resumed ? "/verify?resumed=1" : "/verify");
    } catch (e) {
      const code = e instanceof ApiError ? e.code : "";
      if (code === "email_pending_verification" || code === "phone_pending_verification") setExisting("pending");
      else if (code === "email_taken" || code === "phone_taken") setExisting("taken");
      if (code === "duplicate") setErr(t("errors.duplicate"));
      else setErr(errorText(e, t));
    } finally { setBusy(false); }
  };
  return (
    <AuthCard title={t("auth.registerTitle")} sub={t("auth.registerSub")}>
      <form onSubmit={submit} noValidate>
        {err && <div className="alert alert-error" style={{ marginBottom: 16 }} role="alert">{err}</div>}
        {existing && (
          <div className="row" style={{ marginBottom: 16, flexWrap: "wrap", gap: 8 }}>
            <Link className="btn btn-primary btn-sm" to={`/login?identifier=${encodeURIComponent(contact)}`}>{existing === "pending" ? t("auth.goLogin") : t("auth.login")}</Link>
            <Link className="btn btn-ghost btn-sm" to={`/forgot?identifier=${encodeURIComponent(contact)}`}>{t("auth.forgot")}</Link>
          </div>
        )}
        <div className="row" style={{ marginBottom: 16 }}>
          <button type="button" className={`chip ${mode === "email" ? "active" : ""}`} onClick={() => setMode("email")}>{t("auth.useEmail")}</button>
          <button type="button" className={`chip ${mode === "phone" ? "active" : ""}`} onClick={() => setMode("phone")}>{t("auth.usePhone")}</button>
        </div>
        {mode === "email"
          ? <Field label={t("auth.email")} error={errs.email}><input className="input" type="email" autoComplete="email" value={f.email} onChange={set("email")} aria-invalid={!!errs.email} dir="ltr" /></Field>
          : <Field label={t("auth.phone")} error={errs.phone}><input className="input" type="tel" autoComplete="tel" placeholder="+212…" value={f.phone} onChange={set("phone")} aria-invalid={!!errs.phone} dir="ltr" /></Field>}
        <Field label={t("auth.displayName")} error={errs.displayName}><input className="input" autoComplete="name" value={f.displayName} onChange={set("displayName")} maxLength={60} aria-invalid={!!errs.displayName} /></Field>
        <Field label={t("auth.username")} error={errs.username} hint={t("auth.usernameHint")}><input className="input" autoComplete="username" value={f.username} onChange={set("username")} maxLength={30} aria-invalid={!!errs.username} dir="ltr" /></Field>
        <Field label={t("auth.password")} error={errs.password} hint={t("auth.passwordHint")}><input className="input" type="password" autoComplete="new-password" value={f.password} onChange={set("password")} aria-invalid={!!errs.password} /></Field>
        <Field label={t("auth.birthDate")} error={errs.birthDate} hint={t("auth.ageHint")}><input className="input" type="date" value={f.birthDate} onChange={set("birthDate")} max={new Date().toISOString().slice(0, 10)} aria-invalid={!!errs.birthDate} /></Field>
        <Field label={t("idn.gender.title")} hint={t("idn.gender.hint")}><GenderPicker value={gender} onChange={setGender} /></Field>
        <label className="checkbox" style={{ marginBottom: 24 }}><input type="checkbox" checked={f.acceptTerms} onChange={set("acceptTerms")} /> <span>{t("auth.acceptTerms")} — <Link to="/p/terms" style={{ color: "var(--link)" }}>terms</Link> · <Link to="/p/privacy" style={{ color: "var(--link)" }}>privacy</Link></span></label>
        <button className="btn btn-primary btn-lg btn-block" disabled={busy || !f.acceptTerms}>{busy ? t("common.loading") : t("auth.register")}</button>
      </form>
      <p className="muted small" style={{ textAlign: "center", marginTop: 24 }}>{t("auth.haveAccount")} <Link to="/login" className="bold" style={{ color: "var(--text)" }}>{t("auth.login")}</Link></p>
    </AuthCard>
  );
}

type VerifyStatus = { verified: boolean; channel: "email" | "phone" | null; target: string | null; activeCode: boolean; expiresInSec: number; resendAfterSec: number };
/**
 * تأكيد البريد/الهاتف: يعرف حالة الرمز من الخادم، فيرسل رمزاً تلقائياً لمن لا يملك رمزاً صالحاً
 * (دخول بحساب غير مؤكد مثلاً)، مع عدّ تنازلي لإعادة الإرسال ورسائل واضحة عند تعذّر الإرسال.
 */
export function Verify() {
  const { t } = useI18n();
  const { user, ready, reload, logout } = useAuth();
  const nav = useNavigate();
  const [sp] = useSearchParams();
  const [status, setStatus] = useState<VerifyStatus | null>(null);
  const [code, setCode] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(sp.get("resumed") ? { ok: true, text: t("auth.resumed") } : null);
  const [busy, setBusy] = useState(false);
  const [sending, setSending] = useState(false);
  const [wait, setWait] = useState(0);
  const autoSent = useRef(false);
  const verified = !!user && (user.emailVerified || user.phoneVerified);
  useEffect(() => {
    if (wait <= 0) return;
    const tm = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(tm);
  }, [wait]);
  const send = useCallback(async (auto = false) => {
    setSending(true); if (!auto) setMsg(null);
    try {
      const r = await api<{ ok: true; verification?: { expiresInSec: number; resendAfterSec: number } }>("/auth/resend-verification", { body: status?.channel ? { channel: status.channel } : {} });
      setWait(r.verification?.resendAfterSec ?? 60);
      setStatus((s) => (s ? { ...s, activeCode: true, expiresInSec: r.verification?.expiresInSec ?? 600 } : s));
      setMsg({ ok: true, text: t("auth.resent") });
    } catch (e) {
      if (e instanceof ApiError && e.code === "nothing_to_verify") { await reload(); return; }
      const after = e instanceof ApiError ? (e.details as { retryAfterSec?: number } | undefined)?.retryAfterSec : undefined;
      if (after) setWait(Math.ceil(after));
      setMsg({ ok: false, text: errorText(e, t) });
    } finally { setSending(false); }
  }, [status?.channel, reload, t]);
  useEffect(() => {
    if (!user || verified) return;
    let alive = true;
    api<VerifyStatus>("/auth/verification").then(async (s) => {
      if (!alive) return;
      if (s.verified) { await reload(); return; }
      setStatus(s); setWait(s.resendAfterSec);
    }, (e) => { if (alive) setMsg({ ok: false, text: errorText(e, t) }); });
    return () => { alive = false; };
  }, [user, verified, reload, t]);
  useEffect(() => {
    if (!status || status.activeCode || autoSent.current) return;
    autoSent.current = true;
    void send(true);
  }, [status, send]);
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setMsg(null);
    try { await api("/auth/verify-contact", { body: { code, ...(status?.channel ? { channel: status.channel } : {}) } }); await reload(); nav("/home"); }
    catch (e) { setMsg({ ok: false, text: errorText(e, t) }); } finally { setBusy(false); }
  };
  if (ready && !user) return <Navigate to="/login" replace />;
  if (verified) return <Navigate to="/home" replace />;
  const target = status?.target ?? user?.email ?? user?.phone ?? "";
  return (
    <AuthCard title={t("auth.verifyTitle")} sub={t("auth.verifySub")}>
      <form onSubmit={submit}>
        <p className="bold" style={{ marginTop: -12, marginBottom: 4 }} dir="auto">{status?.activeCode ? t("auth.codeSentTo", { target }) : target}</p>
        {status?.activeCode && <p className="small muted" style={{ marginBottom: 16 }}>{t("auth.codeValidFor", { m: Math.max(1, Math.round((status.expiresInSec || 600) / 60)) })}</p>}
        {msg && <div className={`alert ${msg.ok ? "alert-success" : "alert-error"}`} style={{ marginBottom: 16 }} role="status">{msg.text}</div>}
        <Field label={t("auth.code")}><input className="input otp" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} autoFocus dir="ltr" /></Field>
        <button className="btn btn-primary btn-lg btn-block" disabled={busy || code.length !== 6}>{busy ? t("common.loading") : t("auth.verify")}</button>
        <button type="button" className="btn btn-ghost btn-block" style={{ marginTop: 12 }} onClick={() => send()} disabled={sending || wait > 0}>
          {sending ? t("auth.sending") : wait > 0 ? t("auth.resendIn", { s: wait }) : status && !status.activeCode ? t("auth.sendNow") : t("auth.resend")}
        </button>
        {status?.channel === "email" && <p className="small muted" style={{ textAlign: "center", marginTop: 12 }}>{t("auth.checkSpam")}</p>}
      </form>
      <p className="small" style={{ textAlign: "center", marginTop: 24 }}><button type="button" className="btn btn-ghost btn-sm" onClick={() => { void logout().then(() => nav("/login")); }}>{t("nav.logout")}</button></p>
    </AuthCard>
  );
}

export function Forgot() {
  const { t } = useI18n();
  const nav = useNavigate();
  const [sp] = useSearchParams();
  const [step, setStep] = useState<1 | 2>(1);
  const [identifier, setId] = useState(sp.get("identifier") ?? "");
  const [code, setCode] = useState("");
  const [pw, setPw] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [wait, setWait] = useState(0);
  useEffect(() => {
    if (wait <= 0) return;
    const tm = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(tm);
  }, [wait]);
  const fail = (e: unknown) => {
    const after = e instanceof ApiError ? (e.details as { retryAfterSec?: number } | undefined)?.retryAfterSec : undefined;
    if (after) setWait(Math.ceil(after));
    setErr(errorText(e, t));
  };
  const sendCode = async () => {
    const r = await api<{ ok: true; resendAfterSec?: number }>("/auth/password/forgot", { body: { identifier: identifier.trim() } });
    setWait(r.resendAfterSec ?? 60);
  };
  const resend = async () => { setBusy(true); setErr(null); try { await sendCode(); } catch (e) { fail(e); } finally { setBusy(false); } };
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setErr(null);
    try {
      if (step === 1) { await sendCode(); setStep(2); }
      else { await api("/auth/password/reset", { body: { identifier: identifier.trim(), code, newPassword: pw } }); nav("/login?reset=1"); }
    } catch (e) { fail(e); } finally { setBusy(false); }
  };
  return (
    <AuthCard title={t("auth.resetTitle")} sub={step === 1 ? t("auth.resetSub") : t("auth.verifySub")}>
      <form onSubmit={submit}>
        {err && <div className="alert alert-error" style={{ marginBottom: 16 }} role="alert">{err}</div>}
        {step === 1 ? <Field label={t("auth.identifier")}><input className="input" value={identifier} onChange={(e) => setId(e.target.value)} autoFocus /></Field> : (<>
          <p className="small muted" style={{ marginBottom: 12 }}>{t("auth.codeValidFor", { m: 10 })}</p>
          <Field label={t("auth.code")}><input className="input otp" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} dir="ltr" /></Field>
          <Field label={t("auth.newPassword")} hint={t("auth.passwordHint")}><input className="input" type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} /></Field>
        </>)}
        <button className="btn btn-primary btn-lg btn-block" disabled={busy || (step === 1 ? identifier.length < 3 : code.length !== 6 || pw.length < 8)}>{busy ? t("common.loading") : step === 1 ? t("auth.sendCode") : t("common.save")}</button>
        {step === 2 && <button type="button" className="btn btn-ghost btn-block" style={{ marginTop: 12 }} onClick={resend} disabled={busy || wait > 0}>{wait > 0 ? t("auth.resendIn", { s: wait }) : t("auth.resend")}</button>}
      </form>
      <p className="small" style={{ textAlign: "center", marginTop: 24 }}><Link to="/login" className="muted">{t("common.back")}</Link></p>
    </AuthCard>
  );
}
