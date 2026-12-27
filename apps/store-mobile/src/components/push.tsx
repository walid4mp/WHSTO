import { useState } from "react";
import { useAction, useLoad } from "../lib/hooks";
import { useT } from "../lib/i18n";
import { disablePush, enablePush, pushState } from "../lib/push";
import { Card, Check, ErrorNote, useToast } from "./ui";

/** يظهر في التطبيق المثبّت فقط. لا يُطلب الإذن قبل أن يضغط المستخدم */
export function PushCard({ ask }: { /** دعوة: تختفي بعد التفعيل */ ask?: boolean }) {
  const { t, lang } = useT(), toast = useToast(), l = useLoad("push", pushState, true), [now, setNow] = useState<boolean>(), on = now ?? l.data === "on";
  const go = useAction(async (v: boolean) => { if (v) await enablePush(lang); else await disablePush(); setNow(v); toast(t(v ? "push.done" : "push.off")); });
  return !l.data || l.data === "none" || (ask && l.data === "on") ? null : <Card><Check label={t("push.title")} hint={t("push.lead")} checked={on} onChange={(v) => void go.run(v)} /><ErrorNote error={go.error} /></Card>;
}
