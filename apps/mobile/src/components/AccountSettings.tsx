import { useState } from "react";
import { View } from "react-native";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { errorText } from "../lib/errors";
import { useI18n } from "../lib/i18n";
import { S } from "../lib/theme";
import { useAsync } from "../lib/useAsync";
import { Avatar, Button, Chip, ErrorState, Field, Loading, Notice, Row, Txt, useToast } from "./ui";

/** تغيير البريد أو الهاتف: رمز تأكيد يُرسل إلى الوسيلة الجديدة */
export function ContactSection() {
  const { t } = useI18n();
  const { user, reload } = useAuth();
  const toast = useToast();
  const [kind, setKind] = useState<"email" | "phone" | null>(null);
  const [value, setValue] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const open = (k: "email" | "phone" | null) => { setKind(k); setValue(""); setPassword(""); setCode(""); setSent(false); setErr(null); };
  const submit = async () => {
    if (!kind) return;
    setErr(null); setBusy(true);
    try {
      if (!sent) { await api("/auth/contact/change", { method: "POST", body: { [kind]: value.trim(), password } }); setSent(true); }
      else { await api("/auth/contact/confirm", { method: "POST", body: { [kind]: value.trim(), code } }); toast(t("acct.changed")); open(null); await reload(); }
    } catch (e) { setErr(errorText(e, t)); } finally { setBusy(false); }
  };
  return (
    <View testID="contact-section" style={{ padding: S(1.5), gap: S(1.25) }}>
      <Row style={{ justifyContent: "space-between" }}><Txt variant="muted">{t("auth.email")}</Txt><Txt variant="small">{user?.email ?? "—"}</Txt></Row>
      <Row style={{ justifyContent: "space-between" }}><Txt variant="muted">{t("auth.phone")}</Txt><Txt variant="small">{user?.phone ?? "—"}</Txt></Row>
      <Row gap={0.75} style={{ flexWrap: "wrap" }}><Chip label={t("acct.changeEmail")} active={kind === "email"} onPress={() => open(kind === "email" ? null : "email")} /><Chip label={t("acct.changePhone")} active={kind === "phone"} onPress={() => open(kind === "phone" ? null : "phone")} /></Row>
      {kind && <>
        {!sent ? <>
          <Field label={t(kind === "email" ? "acct.newEmail" : "acct.newPhone")} value={value} onChangeText={setValue} autoCapitalize="none" autoCorrect={false} keyboardType={kind === "email" ? "email-address" : "phone-pad"} placeholder={kind === "phone" ? "+213…" : undefined} />
          <Field label={t("settings.currentPassword")} value={password} onChangeText={setPassword} secureTextEntry autoComplete="current-password" />
        </> : <Field label={t("auth.code")} hint={t("acct.codeSent", { target: value.trim() })} value={code} onChangeText={(x) => setCode(x.replace(/\D/g, ""))} keyboardType="number-pad" maxLength={6} autoComplete="one-time-code" />}
        {err && <Notice text={err} />}
        <Button title={t(sent ? "common.confirm" : "acct.sendCode")} loading={busy} disabled={busy || !value.trim() || (sent && code.length !== 6)} onPress={submit} />
      </>}
    </View>
  );
}

export function PasswordSection() {
  const { t } = useI18n();
  const toast = useToast();
  const [cur, setCur] = useState("");
  const [next, setNext] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setErr(null);
    if (next.length < 8) return setErr(t("auth.passwordHint"));
    setBusy(true);
    try { await api("/auth/password/change", { method: "POST", body: { currentPassword: cur || undefined, newPassword: next } }); setCur(""); setNext(""); toast(t("acct.pwChanged")); }
    catch (e) { setErr(errorText(e, t)); } finally { setBusy(false); }
  };
  return (
    <View testID="password-section" style={{ padding: S(1.5), gap: S(1.25) }}>
      <Field label={t("settings.currentPassword")} value={cur} onChangeText={setCur} secureTextEntry autoComplete="current-password" />
      <Field label={t("auth.newPassword")} hint={t("auth.passwordHint")} value={next} onChangeText={setNext} secureTextEntry autoComplete="new-password" />
      {err && <Notice text={err} />}
      <Button small title={t("common.save")} loading={busy} disabled={busy || !next} onPress={save} />
    </View>
  );
}

export function BlockedSection() {
  const { t } = useI18n();
  const toast = useToast();
  const s = useAsync(() => api<{ items: Array<{ id: string; username: string; displayName: string; avatarUrl: string | null }> }>("/me/blocks"), []);
  const unblock = async (id: string) => { try { await api(`/users/${id}/block`, { method: "DELETE" }); void s.reload(); } catch (e) { toast(errorText(e, t)); } };
  return (
    <View testID="blocked-section" style={{ padding: S(1.5), gap: S(1) }}>
      {s.loading && !s.data ? <Loading /> : s.error ? <ErrorState error={s.error} onRetry={s.reload} /> : !s.data?.items.length ? <Txt variant="muted">{t("acct.noBlocked")}</Txt>
        : s.data.items.map((u) => <Row key={u.id} gap={1}><Avatar uri={u.avatarUrl} name={u.displayName} size={36} /><View style={{ flex: 1 }}><Txt numberOfLines={1}>{u.displayName}</Txt><Txt variant="faint">@{u.username}</Txt></View><Button small kind="ghost" title={t("acct.unblock")} onPress={() => unblock(u.id)} /></Row>)}
    </View>
  );
}
