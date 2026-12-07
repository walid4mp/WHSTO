import { useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useI18n } from "../lib/i18n";
import { useAuth, type Me } from "../lib/auth";
import { api, ApiError } from "../lib/api";
import { errorText } from "../lib/errors";
import { Field } from "../components/ui";
import { LangSelect } from "../components/Layout";

const device = () => `${navigator.platform || "web"} · ${navigator.userAgent.match(/(Chrome|Firefox|Safari|Edg)\/[\d.]+/)?.[0] ?? "browser"}`.slice(0, 120);

function AuthCard({ title, sub, children }: { title: string; sub: string; children: React.ReactNode }) {
  return (
    <main className="auth">
      <div className="auth-card">
        <div className="row between" style={{ marginBottom: 24 }}>
          <Link to="/" className="row" style={{ gap: 12 }}><img src="/brand/whsto-icon-64.png" alt="WHSTO" width={44} height={44} style={{ borderRadius: 12 }} /></Link>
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
  const [identifier, setId] = useState("");
  const [password, setPw] = useState("");
  const [mfa, setMfa] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const done = (r: Session) => { setSession(r); nav(r.user.emailVerified || r.user.phoneVerified ? sp.get("next") ?? "/home" : "/verify"); };
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setErr(null);
    try {
      if (mfa) done(await api<Session>("/auth/login/2fa", { body: { mfaToken: mfa, code: code.trim(), deviceName: device() } }));
      else {
        const r = await api<Session & { mfaRequired?: boolean; mfaToken?: string }>("/auth/login", { body: { identifier: identifier.trim(), password, deviceName: device() } });
        if (r.mfaRequired) setMfa(r.mfaToken!); else done(r);
      }
    } catch (e) { setErr(errorText(e, t)); } finally { setBusy(false); }
  };
  return (
    <AuthCard title={mfa ? t("auth.twofaTitle") : t("auth.loginTitle")} sub={mfa ? t("auth.twofaSub") : t("auth.loginSub")}>
      <form onSubmit={submit} noValidate>
        {err && <div className="alert alert-error" style={{ marginBottom: 16 }} role="alert">{err}</div>}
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
  const [errs, setErrs] = useState<Record<string, string>>({});
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value });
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
    e.preventDefault(); setErr(null);
    if (!validate()) return;
    setBusy(true);
    try {
      const r = await api<Session>("/auth/register", { body: { ...(mode === "email" ? { email: f.email.trim() } : { phone: f.phone.replace(/\s/g, "") }), password: f.password, username: f.username.trim(), displayName: f.displayName.trim(), birthDate: f.birthDate, acceptTerms: f.acceptTerms, locale } });
      setSession(r); nav("/verify");
    } catch (e) {
      if (e instanceof ApiError && e.code === "duplicate") setErr(t("errors.duplicate"));
      else setErr(errorText(e, t));
    } finally { setBusy(false); }
  };
  return (
    <AuthCard title={t("auth.registerTitle")} sub={t("auth.registerSub")}>
      <form onSubmit={submit} noValidate>
        {err && <div className="alert alert-error" style={{ marginBottom: 16 }} role="alert">{err}</div>}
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
        <label className="checkbox" style={{ marginBottom: 24 }}><input type="checkbox" checked={f.acceptTerms} onChange={set("acceptTerms")} /> <span>{t("auth.acceptTerms")} — <Link to="/p/terms" style={{ color: "var(--link)" }}>terms</Link> · <Link to="/p/privacy" style={{ color: "var(--link)" }}>privacy</Link></span></label>
        <button className="btn btn-primary btn-lg btn-block" disabled={busy || !f.acceptTerms}>{busy ? t("common.loading") : t("auth.register")}</button>
      </form>
      <p className="muted small" style={{ textAlign: "center", marginTop: 24 }}>{t("auth.haveAccount")} <Link to="/login" className="bold" style={{ color: "var(--text)" }}>{t("auth.login")}</Link></p>
    </AuthCard>
  );
}

export function Verify() {
  const { t } = useI18n();
  const { user, reload } = useAuth();
  const nav = useNavigate();
  const [code, setCode] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setMsg(null);
    try { await api("/auth/verify-contact", { body: { code } }); await reload(); nav("/home"); }
    catch (e) { setMsg({ ok: false, text: errorText(e, t) }); } finally { setBusy(false); }
  };
  const resend = async () => {
    try { await api("/auth/resend-verification", { method: "POST" }); setMsg({ ok: true, text: t("auth.resent") }); } catch (e) { setMsg({ ok: false, text: errorText(e, t) }); }
  };
  return (
    <AuthCard title={t("auth.verifyTitle")} sub={`${t("auth.verifySub")} ${user?.email ?? user?.phone ?? ""}`}>
      <form onSubmit={submit}>
        {msg && <div className={`alert ${msg.ok ? "alert-success" : "alert-error"}`} style={{ marginBottom: 16 }} role="status">{msg.text}</div>}
        <Field label={t("auth.code")}><input className="input otp" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} autoFocus dir="ltr" /></Field>
        <button className="btn btn-primary btn-lg btn-block" disabled={busy || code.length !== 6}>{busy ? t("common.loading") : t("auth.verify")}</button>
        <button type="button" className="btn btn-ghost btn-block" style={{ marginTop: 12 }} onClick={resend}>{t("auth.resend")}</button>
      </form>
    </AuthCard>
  );
}

export function Forgot() {
  const { t } = useI18n();
  const nav = useNavigate();
  const [step, setStep] = useState<1 | 2>(1);
  const [identifier, setId] = useState("");
  const [code, setCode] = useState("");
  const [pw, setPw] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setErr(null);
    try {
      if (step === 1) { await api("/auth/password/forgot", { body: { identifier: identifier.trim() } }); setStep(2); }
      else { await api("/auth/password/reset", { body: { identifier: identifier.trim(), code, newPassword: pw } }); nav("/login?reset=1"); }
    } catch (e) { setErr(errorText(e, t)); } finally { setBusy(false); }
  };
  return (
    <AuthCard title={t("auth.resetTitle")} sub={step === 1 ? t("auth.resetSub") : t("auth.verifySub")}>
      <form onSubmit={submit}>
        {err && <div className="alert alert-error" style={{ marginBottom: 16 }} role="alert">{err}</div>}
        {step === 1 ? <Field label={t("auth.identifier")}><input className="input" value={identifier} onChange={(e) => setId(e.target.value)} autoFocus /></Field> : (<>
          <Field label={t("auth.code")}><input className="input otp" inputMode="numeric" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} dir="ltr" /></Field>
          <Field label={t("auth.newPassword")} hint={t("auth.passwordHint")}><input className="input" type="password" autoComplete="new-password" value={pw} onChange={(e) => setPw(e.target.value)} /></Field>
        </>)}
        <button className="btn btn-primary btn-lg btn-block" disabled={busy || (step === 1 ? identifier.length < 3 : code.length !== 6 || pw.length < 8)}>{busy ? t("common.loading") : step === 1 ? t("auth.sendCode") : t("common.save")}</button>
      </form>
      <p className="small" style={{ textAlign: "center", marginTop: 24 }}><Link to="/login" className="muted">{t("common.back")}</Link></p>
    </AuthCard>
  );
}
