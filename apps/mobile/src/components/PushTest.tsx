import { useState } from "react";
import { View } from "react-native";
import { api } from "../lib/api";
import { errorText } from "../lib/errors";
import { useI18n } from "../lib/i18n";
import { useAsync } from "../lib/useAsync";
import { Button, Row, Txt, useToast } from "./ui";
import { S } from "../lib/theme";

type Result = { devices: number; results?: Array<{ via: string; ok: boolean; error: string | null }>; scheduled?: boolean; delaySec?: number };

/** إشعار تجريبي إلى أجهزة صاحب الحساب: «الآن» لاختبار الواجهة/الخلفية، و«بعد 15 ثانية» لاختباره والتطبيق مغلق تماماً */
export function PushTest() {
  const { t } = useI18n();
  const toast = useToast();
  const devices = useAsync(() => api<{ items: unknown[] }>("/me/push-tokens"), []);
  const [busy, setBusy] = useState<0 | 15 | null>(null);
  const send = async (delaySec: 0 | 15) => {
    setBusy(delaySec);
    try {
      const r = await api<Result>("/me/push-test", { body: { delaySec } });
      if (!r.devices) toast(t("pushTest.noDevice"));
      else if (r.scheduled) toast(t("pushTest.scheduled", { s: r.delaySec ?? delaySec }));
      else {
        const ok = r.results?.filter((x) => x.ok).length ?? 0;
        const err = r.results?.find((x) => !x.ok)?.error;
        toast(ok ? t("pushTest.sent", { ok, n: r.devices }) : t("pushTest.failed", { e: err ?? "?" }));
      }
      devices.reload();
    } catch (e) { toast(errorText(e, t)); } finally { setBusy(null); }
  };
  const n = devices.data?.items.length;
  return (
    <View style={{ padding: S(1.5), gap: S(1) }} testID="push-test">
      <Txt variant="faint">{t("pushTest.hint")}</Txt>
      {n !== undefined && <Txt variant="faint" testID="push-devices">{n ? t("pushTest.devices", { n }) : t("pushTest.noDevice")}</Txt>}
      <Row style={{ gap: S(1) }}>
        <Button small kind="secondary" title={t("pushTest.now")} loading={busy === 0} disabled={busy !== null} onPress={() => send(0)} testID="push-test-now" />
        <Button small kind="gold" title={t("pushTest.later")} loading={busy === 15} disabled={busy !== null} onPress={() => send(15)} testID="push-test-later" />
      </Row>
    </View>
  );
}
