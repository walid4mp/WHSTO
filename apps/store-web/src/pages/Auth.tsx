import { useEffect, useRef, useState } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { whsto } from "../lib/api";
import { safeNext, useAuth, type Signed } from "../lib/auth";
import { useT } from "../lib/i18n";
import { useAction } from "../lib/util";
import { Check, ErrorNote, Input, onSubmit, Submit, useTitle, useToast } from "../ui";

const SOCIAL = "https://www.whsto.com/WHSTO.SOCIAL";
const device = () => "WHSTO STORE (web)";

export function Login() {
  const { t } = useT(), { me, signIn } = useAuth(), [sp] = useSearchParams(), next = safeNext(sp.get("next"));
  const [identifier, setId] = useState(""), [password, setPw] = useState(""), [mfa, setMfa] = useState(""), [code, setCode] = useState("");
  useTitle(t("auth.login"));
  const go = useAction(async () => {
    const r = await whsto<Signed | { mfaRequired: true; mfaToken: string }>(mfa ? "/auth/login/2fa" : "/auth/login", { auth: false, body: mfa ? { mfaToken: mfa, code: code.trim(), deviceName: device() } : { identifier: identifier.trim(), password, deviceName: device() } });
    if ("mfaRequired" in r) { setMfa(r.mfaToken); setPw(""); } else signIn(r);
  });
  if (me) return <Navigate to={next} replace />;
  return <form className="card" onSubmit={onSubmit(go.run)}>
    <h1>{t("auth.login")}</h1>
    {mfa ? <Input key="mfa" label={t("auth.mfa")} hint={t("auth.mfa_hint")} value={code} onText={setCode} autoFocus autoComplete="one-time-code" minLength={6} maxLength={20} dir="ltr" /> : <>
      <p>{t("auth.login_lead")}</p>
      <Input label={t("auth.identifier")} value={identifier} onText={setId} autoComplete="username" minLength={3} maxLength={254} dir="ltr" autoCapitalize="none" />
      <Input label={t("auth.password")} type="password" value={password} onText={setPw} autoComplete="current-password" maxLength={128} dir="ltr" />
      <a href={`${SOCIAL}/forgot`}>{t("auth.forgot")}</a></>}
    <ErrorNote error={go.error} />
    <Submit busy={go.busy}>{t(mfa ? "auth.continue" : "auth.login")}</Submit>
    {mfa ? <button type="button" className="link" onClick={() => { setMfa(""); setCode(""); go.setError(undefined); }}>{t("c.back")}</button> : <p>{t("auth.no_account")} <Link to={`/register?next=${encodeURIComponent(next)}`}>{t("auth.register")}</Link></p>}
  </form>;
}

export function Register() {
  const { t, lang } = useT(), { me, signIn } = useAuth(), nav = useNavigate(), [sp] = useSearchParams(), next = safeNext(sp.get("next"));
  const [f, set] = useState({ email: "", displayName: "", username: "", birthDate: "", password: "" }), [ok, setOk] = useState(false), made = useRef(false);
  useTitle(t("auth.register"));
  const go = useAction(async () => {
    const r = await whsto<Signed>("/auth/register", { auth: false, body: { ...f, email: f.email.trim(), username: f.username.trim(), displayName: f.displayName.trim(), locale: lang, acceptTerms: true, deviceName: device() } });
    made.current = true; signIn(r); nav(`/verify?next=${encodeURIComponent(next)}`, { replace: true });
  });
  if (me && !made.current) return <Navigate to={next} replace />;
  const on = (k: keyof typeof f) => (v: string) => set((p) => ({ ...p, [k]: v }));
  return <form className="card" onSubmit={onSubmit(go.run)}>
    <h1>{t("auth.register")}</h1><p>{t("auth.register_lead")}</p>
    <Input label={t("auth.name")} value={f.displayName} onText={on("displayName")} autoComplete="name" maxLength={64} />
    <Input label={t("auth.username")} hint={t("auth.username_hint")} value={f.username} onText={on("username")} autoComplete="username" pattern="[a-zA-Z0-9_.]{3,32}" dir="ltr" autoCapitalize="none" />
    <Input label={t("auth.email")} type="email" value={f.email} onText={on("email")} autoComplete="email" maxLength={254} dir="ltr" />
    <Input label={t("auth.birth")} type="date" value={f.birthDate} onText={on("birthDate")} autoComplete="bday" max={new Date().toISOString().slice(0, 10)} />
    <Input label={t("auth.password")} hint={t("auth.password_hint")} type="password" value={f.password} onText={on("password")} autoComplete="new-password" minLength={8} maxLength={128} pattern="(?=.*[A-Za-z])(?=.*[0-9]).*" dir="ltr" />
    <Check label={t("auth.terms")} checked={ok} onChange={setOk} /><a href={`${SOCIAL}/p/terms`} target="_blank" rel="noreferrer">{t("auth.read_terms")}</a>
    <ErrorNote error={go.error} />
    <Submit busy={go.busy} disabled={!ok}>{t("auth.register")}</Submit>
    <p>{t("auth.have_account")} <Link to={`/login?next=${encodeURIComponent(next)}`}>{t("auth.login")}</Link></p>
  </form>;
}

export function Verify() {
  const { t } = useT(), { me, reload } = useAuth(), toast = useToast(), [sp] = useSearchParams(), next = safeNext(sp.get("next")), [code, setCode] = useState(""), [target, setTarget] = useState(""), asked = useRef(false);
  useTitle(t("auth.verify"));
  const go = useAction(async () => { await whsto("/auth/verify-contact", { body: { code: code.trim() } }); await reload(); });
  const again = useAction(async () => { await whsto("/auth/resend-verification", { body: {} }); toast(t("auth.resent")); });
  useEffect(() => {
    if (asked.current) return; asked.current = true;
    // من دخل بحساب قديم غير مؤكد لا يملك رمزاً صالحاً: نرسل له واحداً
    whsto<{ target: string | null; activeCode: boolean; verified: boolean }>("/auth/verification").then((r) => { setTarget(r.target ?? ""); if (r.verified) void reload(); else if (!r.activeCode) void again.run(); }, () => {});
  }, []);
  if (me?.emailVerified || me?.phoneVerified) return <Navigate to={next} replace />;
  return <form className="card" onSubmit={onSubmit(go.run)}>
    <h1>{t("auth.verify")}</h1>{target && <p>{t("auth.verify_lead", { target: `\u2066${target}\u2069` })}</p>}
    <Input label={t("auth.code")} value={code} onText={setCode} inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} dir="ltr" autoFocus />
    <ErrorNote error={go.error ?? again.error} />
    <Submit busy={go.busy}>{t("auth.confirm")}</Submit>
    <button type="button" className="link" disabled={again.busy} onClick={() => void again.run()}>{t("auth.resend")}</button>
  </form>;
}
