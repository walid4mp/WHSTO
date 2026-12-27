import { useMemo, useState } from "react";
import { RefreshControl, ScrollView, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { fmtDate, fmtNum } from "@whsto/i18n";
import { api, ApiError } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { errorText } from "../lib/errors";
import { useAsync } from "../lib/useAsync";
import { uuid } from "../lib/uuid";
import { benefitKeys, loadPlans, usePlans, type Plan } from "../lib/plans";
import { txt } from "../lib/verification";
import { Button, Card, Empty, ErrorState, Header, Loading, Notice, Row, Screen, Sheet, Tabs, Txt, useToast } from "../components/ui";
import { PlanBadge } from "../components/PlanBadge";
import { C, S } from "../lib/theme";

type Sub = { id: string; planKey: string; provider: string; status: "active" | "grace"; autoRenew: boolean; currentPeriodEnd: string; graceUntil: string | null; plan: Plan | null };
type Ev = { id: string; action: string; planKey: string; coins: number | null; periodEnd: string | null; createdAt: string };
type State = { subscription: Sub | null; limits: { storyDurationSec: number; storyStickers: number }; history: Ev[]; coins: number };
type An = { totals: Record<string, number>; daily: Array<{ day: string; views: number }>; top: Array<{ id: string; type: string; body: string; views: number; likes: number }> };
type Tab = "plans" | "mine" | "analytics";

/** الاشتراكات (مطابقة لصفحة الموقع): الباقات، اشتراكي، الإحصائيات المتقدمة. الدفع بالعملات المشحونة عبر المزوّد المعتمد */
export default function SubscriptionsScreen() {
  const { t } = useI18n();
  const q = useLocalSearchParams<{ tab?: string }>();
  const [tab, setTab] = useState<Tab>(q.tab === "mine" || q.tab === "analytics" ? q.tab : "plans");
  const plans = usePlans();
  const st = useAsync(() => api<State>("/me/subscription"), []);
  const reload = () => { st.reload(); void loadPlans(true); };
  return (
    <Screen>
      <Header title={t("subs.title")} onBack={() => router.back()} />
      <Tabs value={tab} onChange={setTab} items={[{ key: "plans", label: t("subs.plans") }, { key: "mine", label: t("subs.mine") }, { key: "analytics", label: t("subs.analytics") }]} />
      <ScrollView contentContainerStyle={{ padding: S(2), gap: S(2) }} refreshControl={<RefreshControl refreshing={false} onRefresh={reload} tintColor={C.purple} />}>
        {tab === "analytics" ? <Analytics /> : st.loading && !st.data ? <Loading /> : st.error && !st.data ? <ErrorState error={st.error} onRetry={st.reload} /> : st.data && (
          tab === "plans" ? <PlansList plans={plans.items} s={st.data} onDone={reload} /> : <MySub s={st.data} reload={st.reload} />
        )}
      </ScrollView>
    </Screen>
  );
}

function PlansList({ plans, s, onDone }: { plans: Plan[]; s: State; onDone: () => void }) {
  const { t, locale } = useI18n();
  const [pick, setPick] = useState<Plan | null>(null);
  const cur = s.subscription;
  if (!plans.length) return <Empty icon="star" title={t("common.empty")} />;
  return (
    <View style={{ gap: S(2) }} testID="plans-list">
      {plans.map((p) => {
        const mine = cur?.planKey === p.key || (!cur && p.key === "free");
        return (
          <Card key={p.key} glowing={mine} style={{ gap: S(1), borderColor: mine ? p.color : undefined }} >
            <Row style={{ justifyContent: "space-between" }}>
              <Row gap={1} style={{ flex: 1 }}><PlanBadge plan={p.key === "free" ? null : p.key} size={24} /><Txt variant="bold" style={{ fontSize: 17, flexShrink: 1 }}>{txt(p.name, locale)}</Txt></Row>
              {mine && <Txt variant="small" style={{ color: C.success }}>{t("subs.current")}</Txt>}
            </Row>
            {!!txt(p.description, locale) && <Txt variant="muted">{txt(p.description, locale)}</Txt>}
            {p.priceCoins != null && <Txt variant="title" style={{ color: p.color }}>{t("subs.perDays", { coins: fmtNum(p.priceCoins, locale), days: p.periodDays })}</Txt>}
            {p.key !== "free" && <Txt variant="faint">{p.renewal === "auto" ? t("subs.autoR") : t("subs.manual")} · {t("subs.graceN", { n: p.graceDays })}</Txt>}
            <View style={{ gap: 4 }}>
              {benefitKeys(p.benefits).map((k) => <Txt key={k} variant="small">• {t(`subs.benefits.${k}`)}</Txt>)}
              {(p.benefits.custom ?? []).map((c, i) => !!txt(c, locale) && <Txt key={`c${i}`} variant="small">• {txt(c, locale)}</Txt>)}
              <Txt variant="small">• {t("subs.storyLimit", { sec: p.limits.storyDurationSec, n: p.limits.storyStickers })}</Txt>
            </View>
            {p.purchasable && <Button small title={cur?.planKey === p.key ? t("subs.renewNow") : cur ? t("subs.switchTo") : t("subs.subscribe")} onPress={() => setPick(p)} testID={`plan-buy-${p.key}`} />}
          </Card>
        );
      })}
      <Txt variant="faint">{t("subs.policy")}</Txt>
      {pick && <Confirm plan={pick} s={s} onClose={() => setPick(null)} onDone={() => { setPick(null); onDone(); }} />}
    </View>
  );
}

function Confirm({ plan, s, onClose, onDone }: { plan: Plan; s: State; onClose: () => void; onDone: () => void }) {
  const { t, locale } = useI18n();
  const toast = useToast();
  // مفتاح ثابت لكل نافذة تأكيد: تكرار الضغط أو إعادة الإرسال بعد انقطاع الشبكة لا يخصم مرتين
  const key = useMemo(() => uuid(), []);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const price = plan.priceCoins ?? 0;
  const short = s.coins < price;
  const buy = async () => {
    setBusy(true); setErr(null);
    try { await api("/subscriptions/purchase", { body: { planKey: plan.key, idempotencyKey: key } }); toast(t("subs.purchased")); onDone(); }
    catch (e) { setErr(errorText(e, t)); setBusy(false); }
  };
  return (
    <Sheet title={t("subs.confirmTitle")} onClose={onClose}>
      <View style={{ gap: S(1.5) }} testID="plan-confirm">
        <Row gap={1}><PlanBadge plan={plan.key} size={28} /><Txt variant="bold" style={{ fontSize: 17 }}>{txt(plan.name, locale)}</Txt></Row>
        <Txt>{t("subs.confirmBody", { coins: fmtNum(price, locale), balance: fmtNum(s.coins, locale) })}</Txt>
        {s.subscription && s.subscription.planKey !== plan.key && <Txt variant="muted">{t("subs.changeNote")}</Txt>}
        {s.subscription?.planKey === plan.key && <Txt variant="muted">{t("subs.renewNote")}</Txt>}
        {short && <Notice text={t("subs.insufficient")} />}
        {short && <Button kind="ghost" small title={t("subs.recharge")} onPress={() => { onClose(); router.push("/wallet"); }} />}
        {err && <Notice text={err} />}
        <Button title={t("common.confirm")} loading={busy} disabled={busy || short} onPress={buy} testID="plan-confirm-buy" />
      </View>
    </Sheet>
  );
}

function MySub({ s, reload }: { s: State; reload: () => void }) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const sub = s.subscription;
  const run = async (path: string, body: unknown, ok: string) => {
    setBusy(true);
    try { await api(path, { body }); toast(t(ok)); reload(); } catch (e) { toast(errorText(e, t)); } finally { setBusy(false); }
  };
  const actionLabel = (a: string) => { const v = t(`subs.actions.${a}`); return v === `subs.actions.${a}` ? a : v; };
  return (
    <View style={{ gap: S(2) }} testID="my-sub">
      {!sub ? <Empty icon="star" title={t("subs.none")} /> : (
        <Card style={{ gap: S(1) }}>
          <Row style={{ justifyContent: "space-between" }}>
            <Row gap={1} style={{ flex: 1 }}><PlanBadge plan={sub.planKey} size={28} /><Txt variant="bold" style={{ fontSize: 17 }}>{sub.plan ? txt(sub.plan.name, locale) : sub.planKey}</Txt></Row>
            <Txt variant="small" style={{ color: sub.status === "active" ? C.success : C.gold }} testID="sub-status">{t(`subs.status.${sub.status}`)}</Txt>
          </Row>
          {sub.status === "grace" && sub.graceUntil && <Notice text={t("subs.graceWarn", { date: fmtDate(sub.graceUntil, locale) })} />}
          <Txt>{sub.autoRenew ? t("subs.renewsOn", { date: fmtDate(sub.currentPeriodEnd, locale) }) : t("subs.endsOn", { date: fmtDate(sub.currentPeriodEnd, locale) })}</Txt>
          {sub.provider === "admin" && <Txt variant="faint">{t("subs.byAdmin")}</Txt>}
          <Txt variant="faint">{t("subs.storyLimit", { sec: s.limits.storyDurationSec, n: s.limits.storyStickers })}</Txt>
          {sub.provider === "coins" && sub.plan?.renewal === "auto" && (sub.autoRenew
            ? <Button kind="ghost" small title={t("subs.stopRenew")} disabled={busy} onPress={() => run("/subscriptions/renewal", { autoRenew: false }, "subs.stopped")} testID="sub-stop" />
            : <Button small title={t("subs.resumeRenew")} disabled={busy || !sub.plan?.purchasable} onPress={() => run("/subscriptions/renewal", { autoRenew: true }, "subs.resumed")} testID="sub-resume" />)}
        </Card>
      )}
      <Button kind="ghost" small icon="refresh" title={t("subs.restore")} disabled={busy} onPress={() => run("/subscriptions/restore", {}, "subs.restored")} testID="sub-restore" />
      <Txt variant="title">{t("subs.history")}</Txt>
      {!s.history.length ? <Txt variant="muted">{t("common.empty")}</Txt> : (
        <Card style={{ padding: 0 }}>
          {s.history.map((e, i) => (
            <Row key={e.id} style={{ padding: S(1.5), borderTopWidth: i ? 1 : 0, borderTopColor: C.border, justifyContent: "space-between" }}>
              <View style={{ flex: 1 }}><Row gap={0.5}><Txt>{actionLabel(e.action)}</Txt><PlanBadge plan={e.planKey} size={14} /></Row><Txt variant="faint">{fmtDate(e.createdAt, locale)}</Txt></View>
              {!!e.coins && <Txt variant="bold" style={{ color: e.coins > 0 ? C.text : C.success }}>{e.coins > 0 ? `-${fmtNum(e.coins, locale)}` : `+${fmtNum(-e.coins, locale)}`}</Txt>}
            </Row>
          ))}
        </Card>
      )}
    </View>
  );
}

function Analytics() {
  const { t, locale } = useI18n();
  const [days, setDays] = useState<"7" | "30" | "90">("30");
  const a = useAsync(() => api<An>("/me/analytics", { query: { days } }).then((d) => ({ d })).catch((e) => { if (e instanceof ApiError && e.code === "plan_required") return { d: null }; throw e; }), [days]);
  return (
    <View style={{ gap: S(2) }} testID="analytics">
      <Row gap={1}>{(["7", "30", "90"] as const).map((d) => <Button key={d} small kind={days === d ? "primary" : "ghost"} title={t(`subs.a.d${d}`)} onPress={() => setDays(d)} />)}</Row>
      {a.loading && !a.data ? <Loading /> : a.error ? <ErrorState error={a.error} onRetry={a.reload} /> : !a.data?.d ? <Empty icon="lock" title={t("subs.a.locked")} /> : (() => {
        const d = a.data.d;
        const max = Math.max(1, ...d.daily.map((x) => x.views));
        return <>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: S(1) }}>
            {(["views", "likes", "comments", "shares", "followersGained", "posts"] as const).map((k) => (
              <Card key={k} style={{ width: "31%", alignItems: "center", padding: S(1.25), gap: 2 }}><Txt variant="bold">{fmtNum(d.totals[k] ?? 0, locale)}</Txt><Txt variant="faint" style={{ textAlign: "center" }}>{t(`subs.a.${k}`)}</Txt></Card>
            ))}
            <Card style={{ width: "31%", alignItems: "center", padding: S(1.25), gap: 2 }}><Txt variant="bold">{d.totals.engagementRate ?? 0}%</Txt><Txt variant="faint" style={{ textAlign: "center" }}>{t("subs.a.engagement")}</Txt></Card>
          </View>
          <Txt variant="title">{t("subs.a.daily")}</Txt>
          {!d.daily.length ? <Txt variant="muted">{t("subs.a.noData")}</Txt> : (
            <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 2, height: 110 }} accessibilityLabel={t("subs.a.daily")}>
              {d.daily.map((x) => <View key={x.day} style={{ flex: 1, height: `${(x.views / max) * 100}%`, backgroundColor: C.purple, borderRadius: 3, minHeight: 2 }} />)}
            </View>
          )}
          <Txt variant="title">{t("subs.a.top")}</Txt>
          {!d.top.length ? <Txt variant="muted">{t("subs.a.noData")}</Txt> : d.top.map((p) => (
            <Card key={p.id} style={{ padding: S(1.5) }}><Row style={{ justifyContent: "space-between" }}><Txt numberOfLines={1} style={{ flex: 1 }} onPress={() => router.push(`/post/${p.id}`)}>{p.body || p.type}</Txt><Txt variant="faint">{fmtNum(p.views, locale)} · {fmtNum(p.likes, locale)}</Txt></Row></Card>
          ))}
        </>;
      })()}
    </View>
  );
}
