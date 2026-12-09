import { useCallback, useEffect, useRef, useState } from "react";
import { ScrollView } from "react-native";
import { api, ApiError } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useI18n } from "../lib/i18n";
import { errorText } from "../lib/errors";
import { Button, Field, Header, Notice, Screen, Txt } from "../components/ui";
import { S } from "../lib/theme";

type Status = { verified: boolean; channel: "email" | "phone" | null; target: string | null; activeCode: boolean; expiresInSec: number; resendAfterSec: number };
type Issue = { channel: string; sent: boolean; expiresInSec: number; resendAfterSec: number };

/**
 * تأكيد البريد/الهاتف برمز OTP — شرط لاستخدام التطبيق.
 * يعرف حالة الرمز من الخادم: إن لم يُرسل رمز صالح (دخول بحساب غير مؤكد مثلاً) يرسله تلقائياً،
 * ويعرض عدّاً تنازلياً لإعادة الإرسال ورسائل واضحة عند تعذّر الإرسال.
 */
export default function Verify() {
  const { t } = useI18n();
  const { user, reload, logout } = useAuth();
  const [status, setStatus] = useState<Status | null>(null);
  const [code, setCode] = useState("");
  const [msg, setMsg] = useState<{ kind: "error" | "success" | "info"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [sending, setSending] = useState(false);
  const [wait, setWait] = useState(0);
  const autoSent = useRef(false);

  // عدّ تنازلي لإعادة الإرسال
  useEffect(() => {
    if (wait <= 0) return;
    const tm = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(tm);
  }, [wait]);

  const channel = status?.channel;
  const send = useCallback(async (auto = false) => {
    setSending(true); if (!auto) setMsg(null);
    try {
      const r = await api<{ ok: true; verification?: Issue }>("/auth/resend-verification", { body: channel ? { channel } : {} });
      setWait(r.verification?.resendAfterSec ?? 60);
      setStatus((s) => (s ? { ...s, activeCode: true, expiresInSec: r.verification?.expiresInSec ?? 600 } : s));
      setMsg({ kind: "success", text: t("auth.resent") });
    } catch (e) {
      if (e instanceof ApiError && e.code === "nothing_to_verify") { await reload(); return; }
      const after = e instanceof ApiError ? (e.details as { retryAfterSec?: number } | undefined)?.retryAfterSec : undefined;
      if (after) setWait(Math.ceil(after));
      setMsg({ kind: "error", text: errorText(e, t) });
    } finally { setSending(false); }
  }, [channel, reload, t]);

  // حالة الرمز عند فتح الشاشة، وإرسال تلقائي إن لم يوجد رمز صالح
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const s = await api<Status>("/auth/verification");
        if (!alive) return;
        if (s.verified) { await reload(); return; }
        setStatus(s);
        setWait(s.resendAfterSec);
      } catch (e) { if (alive) setMsg({ kind: "error", text: errorText(e, t) }); }
    })();
    return () => { alive = false; };
  }, [reload, t]);
  useEffect(() => {
    if (!status || status.activeCode || autoSent.current) return;
    autoSent.current = true;
    void send(true);
  }, [status, send]);

  const verify = async () => {
    setBusy(true); setMsg(null);
    try { await api("/auth/verify-contact", { body: { code: code.trim(), ...(status?.channel ? { channel: status.channel } : {}) } }); await reload(); }
    catch (e) { setMsg({ kind: "error", text: errorText(e, t) }); } finally { setBusy(false); }
  };
  const target = status?.target ?? user?.email ?? user?.phone ?? "";
  return (
    <Screen>
      <Header title={t("auth.verifyTitle")} />
      <ScrollView contentContainerStyle={{ padding: S(3), gap: S(2) }} keyboardShouldPersistTaps="handled">
        <Txt variant="muted">{t("auth.verifySub")}</Txt>
        <Txt variant="bold">{status?.activeCode ? t("auth.codeSentTo", { target }) : target}</Txt>
        {status?.activeCode ? <Txt variant="small">{t("auth.codeValidFor", { m: Math.max(1, Math.round((status.expiresInSec || 600) / 60)) })}</Txt> : null}
        {msg && <Notice kind={msg.kind} text={msg.text} />}
        <Field label={t("auth.code")} value={code} onChangeText={(v) => setCode(v.replace(/\D/g, ""))} keyboardType="number-pad" autoComplete="one-time-code" textContentType="oneTimeCode" maxLength={6} autoFocus />
        <Button title={t("auth.verify")} onPress={verify} loading={busy} disabled={code.trim().length !== 6} />
        <Button
          title={sending ? t("auth.sending") : wait > 0 ? t("auth.resendIn", { s: wait }) : status && !status.activeCode ? t("auth.sendNow") : t("auth.resend")}
          kind="ghost" onPress={() => send()} disabled={sending || wait > 0} />
        {status?.channel === "email" ? <Txt variant="faint" style={{ textAlign: "center" }}>{t("auth.checkSpam")}</Txt> : null}
        <Button title={t("nav.logout")} kind="plain" onPress={logout} />
      </ScrollView>
    </Screen>
  );
}
