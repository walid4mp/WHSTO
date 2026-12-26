import { Redirect, useLocalSearchParams } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Btn, ErrorNote, Field, Screen, Txt, useToast } from "../components/ui";
import { whsto } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useAction } from "../lib/hooks";
import { useT } from "../lib/i18n";
import { goNext } from "../lib/next";

export default function Verify() {
  const { t } = useT(), { me, reload } = useAuth(), toast = useToast(), { next } = useLocalSearchParams<{ next?: string }>(), [code, setCode] = useState(""), [target, setTarget] = useState(""), asked = useRef(false);
  const go = useAction(async () => { await whsto("/auth/verify-contact", { body: { code: code.trim() } }); await reload(); goNext(next); }), again = useAction(async () => { await whsto("/auth/resend-verification", { body: {} }); toast(t("auth.resent")); });
  useEffect(() => {
    if (asked.current || !me) return; asked.current = true;
    // حساب قديم غير مؤكد لا يملك رمزاً صالحاً: نرسل له واحداً
    whsto<{ target: string | null; activeCode: boolean; verified: boolean }>("/auth/verification").then((r) => { setTarget(r.target ?? ""); if (r.verified) void reload().then(() => goNext(next)); else if (!r.activeCode) void again.run(); }, () => {});
  });
  if (!me) return <Redirect href="/login" />;
  return <Screen title={t("auth.verify")}>{!!target && <Txt>{t("auth.verify_lead", { target: `\u2066${target}\u2069` })}</Txt>}<Field label={t("auth.code")} ltr autoFocus keyboardType="number-pad" autoComplete="one-time-code" maxLength={6} value={code} onChangeText={setCode} /><ErrorNote error={go.error ?? again.error} /><Btn kind="main" title={t("auth.confirm")} busy={go.busy} disabled={!/^\d{6}$/.test(code.trim())} onPress={() => void go.run()} /><Btn title={t("auth.resend")} busy={again.busy} onPress={() => void again.run()} /></Screen>;
}
