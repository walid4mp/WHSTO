import { useState } from "react";
import { Pressable, ScrollView, View, useWindowDimensions } from "react-native";
import { router } from "expo-router";
import { fmtDate, fmtMoney, fmtNum } from "@whsto/i18n";
import { api } from "../lib/api";
import { errorText } from "../lib/errors";
import { useI18n } from "../lib/i18n";
import { useAsync } from "../lib/useAsync";
import { C, G, R, S } from "../lib/theme";
import { Button, Card, Chip, ErrorState, Field, Gradient, Header, Loading, Notice, Row, Screen, Sheet, Txt, useToast } from "../components/ui";
import { Icon } from "../components/Icon";

type Check = { value: number | boolean; required: number | boolean; ok: boolean };
type Dash = {
  creator: { status: string; category: string; subscriptionPriceCoins: number | null; kycStatus: string; payoutEligible: boolean } | null;
  periodDays: number; followersGained: { day: string; n: number }[];
  content: { posts: number; views: string; likes: string; comments: string; shares: string };
  subscriptions: { active: number; total: number };
  topPosts: { id: string; body: string | null; views: number; likes: number; comments: number; type: string }[];
  earnings: { diamonds: number; estimatedUsd: number; payoutMinimumDiamonds: number; payoutEligible: boolean };
  payouts: { id: string; diamonds: number; amountCents: number; status: string; createdAt: string; rejectionReason?: string | null }[];
};
const PSTATUS = ["requested", "approved", "paid", "rejected"];

function Stat({ label, value, sub, width }: { label: string; value: string; sub?: string; width: number }) {
  return (
    <Card style={{ width, gap: 2, padding: S(1.5) }}>
      <Txt variant="faint" numberOfLines={1}>{label}</Txt>
      <Txt variant="h2">{value}</Txt>
      {sub && <Txt variant="faint">{sub}</Txt>}
    </Card>
  );
}

/** استوديو المبدع (نفس صفحة /creator في الويب): الأهلية، الإحصاءات الحقيقية، الأرباح وطلبات السحب، وسعر الاشتراك */
export default function Creator() {
  const { t, locale } = useI18n();
  const toast = useToast();
  const { width } = useWindowDimensions();
  const [days, setDays] = useState(28);
  const dash = useAsync(() => api<Dash>("/creator/dashboard", { query: { days: String(days) } }), [days]);
  const elig = useAsync(() => api<{ eligible: boolean; checks: Record<string, Check> }>("/creator/eligibility"), []);
  const [category, setCategory] = useState("");
  const [applying, setApplying] = useState(false);
  const [payout, setPayout] = useState(false);
  const apply = async () => {
    if (category.trim().length < 2) return toast(t("common.required"));
    setApplying(true);
    try { await api("/creator/apply", { body: { category: category.trim() } }); dash.reload(); } catch (x) { toast(errorText(x, t)); } finally { setApplying(false); }
  };
  const w = (width - S(2) * 2 - S(1.5)) / 2;
  const d = dash.data;
  return (
    <Screen>
      <Header title={t("creator.title")} onBack={() => router.back()} />
      <Row gap={1} style={{ paddingHorizontal: S(2), paddingBottom: S(1) }}>
        {[7, 28, 90].map((n) => <Chip key={n} label={`${n} ${t("creator.days")}`} active={days === n} onPress={() => setDays(n)} />)}
      </Row>
      {dash.error ? <ErrorState error={dash.error} onRetry={dash.reload} /> : !d ? <Loading /> : (
        <ScrollView contentContainerStyle={{ padding: S(2), paddingTop: S(0.5), gap: S(1.5), paddingBottom: S(6) }} keyboardShouldPersistTaps="handled">
          {!d.creator && (
            <Card style={{ gap: S(1.25) }}>
              <Txt variant="title" accessibilityRole="header">{t("creator.eligibility")}</Txt>
              {elig.error ? <ErrorState error={elig.error} onRetry={elig.reload} /> : !elig.data ? <Loading /> : (
                <>
                  {Object.entries(elig.data.checks).map(([k, c]) => (
                    <Row key={k} style={{ justifyContent: "space-between" }}>
                      <Row gap={0.75} style={{ flex: 1 }}><Icon name={c.ok ? "check" : "x"} size={16} color={c.ok ? C.success : C.danger} /><Txt variant="small" style={{ flex: 1 }}>{t(`creator.checks.${k}`)}</Txt></Row>
                      <Txt variant={c.ok ? "small" : "muted"}>{typeof c.value === "boolean" ? (c.value ? t("common.yes") : t("common.no")) : `${fmtNum(c.value, locale)} / ${typeof c.required === "number" ? fmtNum(c.required, locale) : ""}`}</Txt>
                    </Row>
                  ))}
                  <Notice kind={elig.data.eligible ? "success" : "info"} text={elig.data.eligible ? t("creator.eligible") : t("creator.notEligible")} />
                  {elig.data.eligible && <>
                    <Field label={t("creator.category")} value={category} onChangeText={setCategory} maxLength={40} />
                    <Button title={t("creator.apply")} loading={applying} onPress={apply} />
                  </>}
                </>
              )}
            </Card>
          )}
          <Row gap={1.5} style={{ flexWrap: "wrap" }}>
            <Stat width={w} label={t("creator.followersGained")} value={fmtNum(d.followersGained.reduce((a, x) => a + Number(x.n), 0), locale)} />
            <Stat width={w} label={t("creator.views")} value={fmtNum(d.content.views, locale)} />
            <Stat width={w} label={t("creator.likes")} value={fmtNum(d.content.likes, locale)} />
            <Stat width={w} label={t("creator.subscribers")} value={fmtNum(d.subscriptions.active, locale)} />
            <Stat width={width - S(4)} label={t("wallet.diamonds")} value={fmtNum(d.earnings.diamonds, locale)} sub={`≈ ${fmtMoney(Math.round(d.earnings.estimatedUsd * 100), "USD", locale)}`} />
          </Row>
          <Card style={{ gap: S(1) }}>
            <Txt variant="bold">{t("creator.followersGained")}</Txt>
            {d.followersGained.length === 0 ? <Txt variant="faint">{t("common.empty")}</Txt> : (() => {
              const max = Math.max(...d.followersGained.map((x) => x.n), 1);
              return (
                <View accessibilityRole="image" accessibilityLabel={t("creator.followersGained")} style={{ height: 96, flexDirection: "row", alignItems: "flex-end", gap: 3 }}>
                  {d.followersGained.map((x) => <Gradient key={x.day} colors={G.primary} horizontal={false} style={{ flex: 1, height: `${Math.max(4, (x.n / max) * 100)}%`, borderRadius: 4 }} />)}
                </View>
              );
            })()}
          </Card>
          <Card style={{ gap: S(0.5) }}>
            <Txt variant="bold">{t("creator.topPosts")}</Txt>
            {d.topPosts.length === 0 ? <Txt variant="faint">{t("common.empty")}</Txt> : d.topPosts.map((p) => (
              <Pressable key={p.id} onPress={() => router.push(`/post/${p.id}`)} accessibilityRole="button" style={({ pressed }) => ({ paddingVertical: S(1), borderRadius: R.sm, opacity: pressed ? 0.7 : 1 })}>
                <Row style={{ justifyContent: "space-between" }}>
                  <Txt variant="small" numberOfLines={1} style={{ flex: 1 }}>{p.body || p.type}</Txt>
                  <Row gap={0.5}><Icon name="eye" size={14} color={C.muted} /><Txt variant="faint">{fmtNum(p.views, locale)}</Txt><Icon name="heart" size={14} color={C.muted} /><Txt variant="faint">{fmtNum(p.likes, locale)}</Txt></Row>
                </Row>
              </Pressable>
            ))}
          </Card>
          {d.creator && (
            <Card style={{ gap: S(1) }}>
              <Row style={{ justifyContent: "space-between" }}>
                <Txt variant="bold">{t("creator.earnings")}</Txt>
                <Button small title={t("creator.payout")} disabled={!d.earnings.payoutEligible || d.earnings.diamonds < d.earnings.payoutMinimumDiamonds} onPress={() => setPayout(true)} />
              </Row>
              {!d.earnings.payoutEligible && <Txt variant="muted">{t("creator.kycNeeded")}</Txt>}
              <Txt variant="faint">{t("creator.payoutMin", { n: fmtNum(d.earnings.payoutMinimumDiamonds, locale) })}</Txt>
              {d.payouts.map((p) => (
                <View key={p.id} style={{ gap: 2, paddingVertical: S(0.75), borderTopWidth: 1, borderTopColor: C.border }}>
                  <Row style={{ justifyContent: "space-between" }}>
                    <Txt variant="small">{fmtNum(p.diamonds, locale)} · {fmtMoney(p.amountCents, "USD", locale)}</Txt>
                    <Txt variant="label" style={{ color: p.status === "paid" ? C.success : p.status === "rejected" ? C.danger : C.muted }}>{PSTATUS.includes(p.status) ? t(`creator.pstatus.${p.status}`) : p.status}</Txt>
                  </Row>
                  <Txt variant="faint">{fmtDate(p.createdAt, locale)}</Txt>
                  {p.status === "rejected" && p.rejectionReason && <Txt variant="faint" style={{ color: C.danger }}>{p.rejectionReason}</Txt>}
                </View>
              ))}
            </Card>
          )}
          {d.creator && <SubscriptionPrice current={d.creator.subscriptionPriceCoins} onSaved={dash.reload} />}
        </ScrollView>
      )}
      {payout && d && <PayoutSheet max={d.earnings.diamonds} min={d.earnings.payoutMinimumDiamonds} onClose={() => setPayout(false)} onDone={() => { setPayout(false); dash.reload(); }} />}
    </Screen>
  );
}

function SubscriptionPrice({ current, onSaved }: { current: number | null; onSaved: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [v, setV] = useState(current ? String(current) : "");
  const [busy, setBusy] = useState(false);
  const save = async () => {
    const n = v.trim() ? Number(v) : null;
    if (n !== null && (!Number.isInteger(n) || n < 50)) return toast(t("errors.validation_error"));
    setBusy(true);
    try { await api("/creator/settings", { method: "PATCH", body: { subscriptionPriceCoins: n } }); toast(t("common.saved")); onSaved(); } catch (x) { toast(errorText(x, t)); } finally { setBusy(false); }
  };
  return (
    <Card style={{ gap: S(1) }}>
      <Field label={t("creator.subscriptionPrice")} hint={t("creator.subscriptionHint")} value={v} onChangeText={(x) => setV(x.replace(/[^0-9]/g, ""))} keyboardType="number-pad" placeholder="—" />
      <Button small kind="secondary" title={t("common.save")} loading={busy} onPress={save} style={{ alignSelf: "flex-start" }} />
    </Card>
  );
}

function PayoutSheet({ max, min, onClose, onDone }: { max: number; min: number; onClose: () => void; onDone: () => void }) {
  const { t } = useI18n();
  const [diamonds, setDiamonds] = useState(String(max));
  const [type, setType] = useState<"bank_transfer" | "paypal">("bank_transfer");
  const [account, setAccount] = useState("");
  const [holder, setHolder] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    const n = Number(diamonds);
    if (!Number.isInteger(n) || n < min || n > max || !account.trim() || !holder.trim()) return setErr(t("errors.validation_error"));
    setBusy(true); setErr(null);
    try { await api("/creator/payouts", { body: { diamonds: n, method: { type, details: { account: account.trim(), holder: holder.trim() } } } }); onDone(); }
    catch (x) { setErr(errorText(x, t)); setBusy(false); }
  };
  return (
    <Sheet title={t("creator.payout")} onClose={onClose}>
      <Field label={t("wallet.diamonds")} hint={`${min} – ${max}`} value={diamonds} onChangeText={(x) => setDiamonds(x.replace(/[^0-9]/g, ""))} keyboardType="number-pad" />
      <Row gap={1}>{(["bank_transfer", "paypal"] as const).map((k) => <Chip key={k} label={t(`creator.methods.${k}`)} active={type === k} onPress={() => setType(k)} />)}</Row>
      <Field label={type === "paypal" ? "PayPal email" : "IBAN"} value={account} onChangeText={setAccount} autoCapitalize="none" autoCorrect={false} keyboardType={type === "paypal" ? "email-address" : "default"} maxLength={200} style={{ writingDirection: "ltr" }} />
      <Field label={t("creator.holder")} value={holder} onChangeText={setHolder} maxLength={200} />
      <Txt variant="faint">{t("creator.payoutReview")}</Txt>
      {err && <Notice text={err} />}
      <Button title={t("common.confirm")} loading={busy} onPress={submit} />
    </Sheet>
  );
}
