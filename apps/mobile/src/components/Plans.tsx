import { useEffect, useState } from "react";
import { AppState, Linking, Platform, View } from "react-native";
import { router } from "expo-router";
import { fmtDay, fmtMoney } from "@whsto/i18n";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { PLAY_BUILD } from "../lib/config";
import { confirmAction } from "../lib/confirm";
import { errorText } from "../lib/errors";
import { useI18n } from "../lib/i18n";
import { store } from "../lib/storage";
import { C, S } from "../lib/theme";
import { useAsync } from "../lib/useAsync";
import { BENEFIT_KEYS, loadVerificationTypes, txt, useVerificationTypes } from "../lib/verification";
import { Icon } from "./Icon";
import { Button, Card, Chip, Notice, Row, Sheet, Txt, Verified } from "./ui";

type SubState = {
  paymentsReady: boolean; trialAvailable: boolean;
  subscription: { type: string; status: string; interval: "month" | "year"; amountCents: number; currentPeriodEnd: string | null; trialEnd: string | null; cancelAtPeriodEnd: boolean } | null;
};
/** نسخ المتاجر لا تعرض اشتراكاً رقمياً يُدفع خارج المتجر (سياسة Google Play وApp Store) */
const STORE_BUILD = PLAY_BUILD || Platform.OS === "ios";

/** باقات التوثيق بالدولار: الدفع في صفحة Stripe بالمتصفح، والشارة تُفعَّل من الخادم بعد تأكيد الدفع */
export function PlansCard({ verified, onChanged }: { verified: boolean; onChanged: () => void }) {
  const { t, locale } = useI18n();
  const plans = useVerificationTypes().filter((x) => x.priceCents);
  const s = useAsync(() => api<SubState>("/verification/subscription"), []);
  const [interval, setInt] = useState<"month" | "year">("month");
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  // العودة من صفحة الدفع: نقرأ الحالة من الخادم
  useEffect(() => { const h = AppState.addEventListener("change", (x) => { if (x === "active") { void s.reload(); onChanged(); } }); return () => h.remove(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const money = (c: number) => fmtMoney(c, "USD", locale);
  const run = async (k: string, fn: () => Promise<void>) => { setErr(null); setBusy(k); try { await fn(); } catch (e) { setErr(errorText(e, t)); } finally { setBusy(null); } };
  const subscribe = (type: string) => run(type, async () => { const r = await api<{ checkoutUrl: string }>("/verification/subscribe", { method: "POST", body: { type, interval } }); await Linking.openURL(r.checkoutUrl); });
  const renewal = (autoRenew: boolean) => run("renewal", async () => {
    if (!autoRenew && !(await confirmAction(t("plan.stop"), t("plan.stopConfirm"), t("common.confirm"), t("common.cancel")))) return;
    await api("/verification/subscription/renewal", { method: "POST", body: { autoRenew } }); await s.reload();
  });
  if (!plans.length || !s.data) return null;
  const { subscription: sub, paymentsReady, trialAvailable } = s.data;
  if (STORE_BUILD && !sub) return <Notice kind="info" text={t("plan.inStore")} />;
  const end = sub?.currentPeriodEnd ? fmtDay(sub.currentPeriodEnd, locale) : "";
  return (
    <View testID="plans" style={{ gap: S(1.5) }}>
      <Txt variant="bold" style={{ fontSize: 18 }}>{t("plan.title")}</Txt>
      {err && <Notice text={err} />}
      {sub ? (
        <Card style={{ gap: S(1) }}>
          <Row gap={1}><Verified type={sub.type} size={28} /><Txt variant="bold">{txt(plans.find((p) => p.key === sub.type)?.name, locale) || sub.type}</Txt></Row>
          <Txt testID="plan-current">{sub.status === "past_due" ? t("plan.pastDue") : sub.cancelAtPeriodEnd ? t("plan.ending", { date: end }) : t(sub.status === "trialing" ? "plan.trialing" : "plan.active", { date: end, p: money(sub.amountCents) })}</Txt>
          <Button small kind="ghost" title={t(sub.cancelAtPeriodEnd ? "plan.resume" : "plan.stop")} disabled={!!busy} onPress={() => renewal(sub.cancelAtPeriodEnd)} testID="plan-renewal" />
        </Card>
      ) : <>
        {!paymentsReady && <Notice kind="info" text={t("plan.soon")} />}
        {verified && <Notice kind="info" text={t("plan.haveBadge")} />}
        <Row gap={0.75}>{(["month", "year"] as const).map((k) => <Chip key={k} label={t(`plan.${k}`)} active={interval === k} onPress={() => setInt(k)} />)}</Row>
        {plans.map((p) => {
          const price = t(interval === "year" ? "plan.perYear" : "plan.perMonth", { p: money(p.priceCents! * (interval === "year" ? 10 : 1)) });
          const trial = trialAvailable && p.trialDays ? p.trialDays : 0;
          return (
            <Card key={p.key} style={{ gap: S(1), borderColor: p.color, borderWidth: 1.5 }}>
              <Row gap={1}><Verified type={p.key} size={28} /><Txt variant="bold" style={{ flex: 1, fontSize: 17 }}>{txt(p.name, locale)}</Txt>{trial > 0 && <Txt variant="bold" style={{ color: C.gold }}>{t("plan.trial", { n: trial })}</Txt>}</Row>
              <Txt variant="h2">{price}</Txt>
              <Txt variant="muted">{txt(p.description, locale)}</Txt>
              {BENEFIT_KEYS.filter((k) => p.benefits[k]).map((k) => <Row key={k} gap={0.75}><Icon name="check" size={16} color={C.gold} /><Txt style={{ flex: 1 }}>{t(`verif.b.${k}`)}</Txt></Row>)}
              <Txt variant="faint">{trial ? t("plan.trialTerms", { n: trial, p: price }) : t("plan.terms", { p: price })}</Txt>
              <Button kind="gold" title={busy === p.key ? t("common.loading") : trial ? t("plan.startTrial", { n: trial }) : t("plan.subscribe")} disabled={!paymentsReady || verified || !!busy} onPress={() => subscribe(p.key)} testID={`plan-buy-${p.key}`} />
            </Card>
          );
        })}
        <Txt variant="faint">{t("plan.secure")} {t("plan.waiting")}</Txt>
      </>}
    </View>
  );
}

const SEEN = "whsto.trialPrompt", EVERY_MS = 24 * 3600_000;
/** عرض التجربة المجانية لغير الموثّقين، مرة كل يوم، ولا يظهر إلا عندما يكون الدفع مفعّلاً والتجربة متاحة */
export function TrialPrompt() {
  const { t, locale } = useI18n();
  const { user } = useAuth();
  const [plan, setPlan] = useState<{ days: number; price: string; key: string } | null>(null);
  const ok = !STORE_BUILD && !!user && !user.verifiedType;
  useEffect(() => {
    if (!ok) return;
    let dead = false;
    const h = setTimeout(async () => {
      try {
        if (Date.now() - Number((await store.get(SEEN)) ?? 0) < EVERY_MS) return;
        const [st, types] = await Promise.all([api<SubState>("/verification/subscription"), loadVerificationTypes()]);
        const p = types.find((x) => x.priceCents && x.trialDays);
        if (dead || !p || !st.paymentsReady || !st.trialAvailable || st.subscription) return;
        await store.set(SEEN, String(Date.now()));
        if (!dead) setPlan({ days: p.trialDays!, price: t("plan.perMonth", { p: fmtMoney(p.priceCents!, "USD", locale) }), key: p.key });
      } catch { /* العرض اختياري */ }
    }, 4000);
    return () => { dead = true; clearTimeout(h); };
  }, [ok]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!plan) return null;
  return (
    <Sheet title={t("plan.promptTitle", { n: plan.days })} onClose={() => setPlan(null)}>
      <View style={{ alignItems: "center" }}><Verified type={plan.key} size={56} /></View>
      <Txt testID="trial-prompt">{t("plan.trialTerms", { n: plan.days, p: plan.price })}</Txt>
      <Button kind="gold" title={t("plan.startTrial", { n: plan.days })} onPress={() => { setPlan(null); router.push("/verification"); }} />
      <Button kind="ghost" title={t("plan.later")} onPress={() => setPlan(null)} testID="trial-later" />
    </Sheet>
  );
}
