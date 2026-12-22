import { useEffect, useState } from "react";
import { Pressable, View } from "react-native";
import { api, ApiError } from "../lib/api";
import { useAuth } from "../lib/auth";
import { errorText } from "../lib/errors";
import { useI18n } from "../lib/i18n";
import { useAsync } from "../lib/useAsync";
import { C, R, S } from "../lib/theme";
import { Button, Field, Notice, Row, Txt, useToast } from "./ui";

type Req = { id: string; oldUsername: string; newUsername: string; status: "pending" | "applied" | "rejected" | "cancelled"; createdAt: string; decidedAt: string | null };
type Info = { username: string; policy: { mode: "auto" | "approval" | "admin_only"; cooldownDays: number; requireReason: boolean }; nextAllowedAt: string | null; pending: Req | null; history: Req[] };

const fmt = (iso: string, locale: string) => new Date(iso).toLocaleDateString(locale === "ar" ? "ar-DZ" : locale, { year: "numeric", month: "short", day: "numeric" });

/** تغيير اسم المستخدم (نفس منطق الموقع): فحص التوفر، سياسة الإدارة، الانتظار، الطلب المعلق، السجل */
export function UsernameSection() {
  const { t, locale } = useI18n();
  const { reload } = useAuth();
  const toast = useToast();
  const info = useAsync(() => api<Info>("/me/username"), []);
  const [name, setName] = useState("");
  const [reason, setReason] = useState("");
  const [check, setCheck] = useState<{ v: string; ok: boolean; reason?: string } | "checking" | null>(null);
  const [busy, setBusy] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const d = info.data;
  const clean = name.trim().replace(/^@/, "");

  useEffect(() => {
    if (!clean || !d || clean.toLowerCase() === d.username.toLowerCase()) { setCheck(null); return; }
    setCheck("checking");
    const tm = setTimeout(() => {
      api<{ available: boolean; reason?: string }>("/username/check", { query: { u: clean } })
        .then((r) => setCheck({ v: clean, ok: r.available, reason: r.reason }), () => setCheck(null));
    }, 350);
    return () => clearTimeout(tm);
  }, [clean, d]);

  const submit = async () => {
    setBusy(true);
    try {
      const r = await api<{ status: "applied" | "pending" }>("/me/username", { body: { username: clean, reason: reason.trim() || undefined } });
      toast(r.status === "applied" ? t("un.applied", { u: clean }) : t("un.requested"));
      setName(""); setReason("");
      if (r.status === "applied") await reload();
      info.reload();
    } catch (e) {
      const nextAt = e instanceof ApiError && e.code === "username_cooldown" ? (e.details as { nextAt?: string } | undefined)?.nextAt : undefined;
      toast(nextAt ? t("un.nextAt", { d: fmt(nextAt, locale) }) : errorText(e, t));
    } finally { setBusy(false); }
  };
  const cancel = async () => {
    try { await api("/me/username/request", { method: "DELETE" }); toast(t("un.cancelled")); info.reload(); } catch (e) { toast(errorText(e, t)); }
  };

  if (!d) return null;
  const blocked = d.policy.mode === "admin_only" || !!d.nextAllowedAt || !!d.pending;
  const ok = typeof check === "object" && !!check?.ok && check.v === clean;
  const checkText = check === "checking" ? t("un.checking") : ok ? t("un.available") : check ? t(`un.reasons.${check.reason ?? "format"}`) : "";
  return (
    <View testID="username-card" style={{ gap: S(1), padding: S(1.5), borderRadius: R.lg, borderWidth: 1, borderColor: C.border, backgroundColor: C.surface }}>
      <Row style={{ justifyContent: "space-between" }}>
        <Txt variant="label">{t("un.title")}</Txt>
        <Txt variant="muted" style={{ writingDirection: "ltr" }}>@{d.username}</Txt>
      </Row>
      <Txt variant="faint">{t(d.policy.mode === "auto" ? "un.modeAuto" : d.policy.mode === "approval" ? "un.modeApproval" : "un.modeAdminOnly")}{d.policy.cooldownDays > 0 && d.policy.mode !== "admin_only" ? ` · ${t("un.cooldownInfo", { n: d.policy.cooldownDays })}` : ""}</Txt>
      {d.pending && (
        <View style={{ gap: S(1) }} testID="username-pending">
          <Notice kind="info" text={t("un.pending", { u: d.pending.newUsername })} />
          <Button small kind="ghost" title={t("un.cancelRequest")} onPress={cancel} />
        </View>
      )}
      {d.nextAllowedAt && !d.pending && <Notice kind="info" text={t("un.nextAt", { d: fmt(d.nextAllowedAt, locale) })} />}
      {!blocked && (
        <>
          <Field testID="username-input" label={t("un.newName")} hint={t("auth.usernameHint")} value={name} onChangeText={setName} autoCapitalize="none" autoCorrect={false} maxLength={31} placeholder="new_name" style={{ writingDirection: "ltr", textAlign: "left" }} />
          {!!checkText && <Txt testID="username-check" variant="small" accessibilityLiveRegion="polite" style={{ color: ok ? C.success : check === "checking" ? C.muted : C.danger }}>{checkText}</Txt>}
          {d.policy.mode === "approval" && <Field label={d.policy.requireReason ? t("un.reason") : t("un.reasonOptional")} value={reason} onChangeText={setReason} maxLength={300} multiline />}
          <Txt variant="faint">{t("un.linksKept")}</Txt>
          <Button testID="username-submit" title={d.policy.mode === "approval" ? t("un.request") : t("un.change")} onPress={submit} loading={busy} disabled={!ok || busy || (d.policy.requireReason && !reason.trim())} />
        </>
      )}
      {d.history.length > 0 && (
        <>
          <Pressable onPress={() => setShowHistory((v) => !v)} accessibilityRole="button" accessibilityState={{ expanded: showHistory }}><Txt variant="small" style={{ color: C.blue }}>{t("un.history")}</Txt></Pressable>
          {showHistory && d.history.map((h) => (
            <Row key={h.id} style={{ justifyContent: "space-between" }}>
              <Txt variant="small" style={{ writingDirection: "ltr", flexShrink: 1 }}>@{h.oldUsername} → @{h.newUsername}</Txt>
              <Txt variant="faint">{t(`un.status.${h.status}`)} · {fmt(h.decidedAt ?? h.createdAt, locale)}</Txt>
            </Row>
          ))}
        </>
      )}
    </View>
  );
}
