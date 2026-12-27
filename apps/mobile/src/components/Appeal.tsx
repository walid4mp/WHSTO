import { useState } from "react";
import { api } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { errorText } from "../lib/errors";
import { Button, Field, Notice, Sheet, Txt, useToast } from "./ui";

/** نموذج الاستئناف: من شاشة حالة الحساب، أو (مع بيانات الدخول) لحساب موقوف من شاشة الدخول */
export function AppealSheet({ path, credentials, onClose, onSent }: { path: string; credentials?: boolean; onClose: () => void; onSent: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [text, setText] = useState("");
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const send = async () => {
    setBusy(true); setErr(null);
    try {
      await api(path, { body: { text: text.trim(), ...(credentials ? { identifier: identifier.trim(), password } : {}) } });
      toast(t("safety.appealSent")); onSent();
    } catch (e) { setErr(errorText(e, t)); } finally { setBusy(false); }
  };
  return (
    <Sheet onClose={onClose} title={t(credentials ? "safety.loginAppealTitle" : "safety.appeal")}>
      {credentials && <>
        <Txt variant="muted">{t("safety.loginAppealHint")}</Txt>
        <Field label={t("auth.identifier")} value={identifier} onChangeText={setIdentifier} autoCapitalize="none" autoComplete="username" />
        <Field label={t("auth.password")} value={password} onChangeText={setPassword} secureTextEntry autoComplete="password" />
      </>}
      <Field label={t("safety.appealText")} value={text} onChangeText={setText} multiline maxLength={2000} testID="appeal-text" />
      {err && <Notice kind="error" text={err} />}
      <Button title={t("safety.appealSend")} loading={busy} disabled={text.trim().length < 10 || (credentials && (!identifier.trim() || !password))} onPress={send} testID="appeal-send" />
    </Sheet>
  );
}
