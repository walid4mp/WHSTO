import { useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { fmtDay, fmtMoney, fmtNum } from "@whsto/i18n";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { errorText } from "../lib/errors";
import { useI18n } from "../lib/i18n";
import { useAsync } from "../lib/useAsync";
import { confirmAction } from "../lib/confirm";
import { uuid } from "../lib/uuid";
import { C, R, S } from "../lib/theme";
import { Button, Card, Chip, Empty, ErrorState, Field, Header, IconButton, Loading, Notice, Row, Screen, Sheet, Tabs, Txt, useToast } from "../components/ui";
import { Icon } from "../components/Icon";

type Metrics = { impressions: number; reach: number; clicks: number; ctr: number; spent: number; budget: number };
type Campaign = { id: string; kind: "boost" | "ad"; name: string; objective: string; status: string; startsAt: string; endsAt: string; reviewReason: string | null; metrics: Metrics };
const OBJECTIVES = ["reach", "engagement", "profile_visits", "video_views"];
const ADV_STATUS = ["pending", "approved", "suspended"];

/**
 * الترويج والإعلانات (نفس صفحة /ads في الويب): حملاتي بأرقام حقيقية، وترويج منشور بالعملات، وحساب المعلن.
 * دفع الإعلانات بالبطاقة (Stripe) لا يُعرض داخل التطبيق التزاماً بسياسات متاجر التطبيقات للمدفوعات الرقمية؛ الترويج بالعملات متاح كاملاً.
 */
export default function Ads() {
  const { t } = useI18n();
  const params = useLocalSearchParams<{ post?: string }>();
  const [tab, setTab] = useState<"campaigns" | "advertiser">("campaigns");
  const [boost, setBoost] = useState<string | null>(params.post ?? null);
  const s = useAsync(() => api<{ items: Campaign[] }>("/campaigns"), []);
  return (
    <Screen>
      <Header title={t("ads.title")} onBack={() => router.back()} right={<IconButton name="megaphone" label={t("ads.boost")} filled onPress={() => setBoost("")} />} />
      <ScrollView contentContainerStyle={{ paddingBottom: S(6), gap: S(1.5), flexGrow: 1 }} keyboardShouldPersistTaps="handled">
        <View style={{ paddingHorizontal: S(2) }}><Notice kind="info" text={t("ads.reviewNote")} /></View>
        <Tabs value={tab} onChange={setTab} items={[{ key: "campaigns", label: t("ads.campaigns") }, { key: "advertiser", label: t("ads.advertiser") }]} />
        <View style={{ paddingHorizontal: S(2), gap: S(1.5), flexGrow: 1 }}>
          {tab === "campaigns" ? (
            s.error ? <ErrorState error={s.error} onRetry={s.reload} /> : !s.data ? <Loading /> : s.data.items.length === 0
              ? <Empty icon="megaphone" title={t("ads.empty")} action={<Button title={t("ads.boost")} icon="megaphone" onPress={() => setBoost("")} />} />
              : s.data.items.map((c) => <CampaignCard key={c.id} c={c} onChange={s.reload} />)
          ) : <Advertiser />}
        </View>
      </ScrollView>
      {boost !== null && <BoostSheet postId={boost} onClose={() => setBoost(null)} onDone={() => { setBoost(null); setTab("campaigns"); s.reload(); }} />}
    </Screen>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return <View style={{ minWidth: 92, flexGrow: 1, gap: 2 }}><Txt variant="faint">{label}</Txt><Txt variant="bold">{value}</Txt></View>;
}

function CampaignCard({ c, onChange }: { c: Campaign; onChange: () => void }) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const m = c.metrics;
  const money = (v: number) => (c.kind === "boost" ? fmtNum(v, locale) : fmtMoney(v, "USD", locale));
  const act = async (a: "pause" | "resume" | "cancel") => {
    if (a === "cancel" && !(await confirmAction(t("ads.cancelCampaign"), "", t("common.confirm"), t("common.cancel")))) return;
    setBusy(true);
    try { await api(`/campaigns/${c.id}/${a}`, { body: {} }); onChange(); } catch (x) { toast(errorText(x, t)); } finally { setBusy(false); }
  };
  const color = c.status === "active" ? C.success : c.status === "rejected" ? C.danger : C.muted;
  return (
    <Card style={{ gap: S(1.25) }}>
      <Row style={{ justifyContent: "space-between", alignItems: "flex-start" }}>
        <View style={{ flex: 1, gap: 2 }}>
          <Txt variant="bold" numberOfLines={1}>{c.name}</Txt>
          <Txt variant="faint">{t(`ads.objectives.${c.objective}`)} · {fmtDay(c.startsAt, locale)} – {fmtDay(c.endsAt, locale)}</Txt>
        </View>
        <View style={{ borderRadius: R.pill, paddingHorizontal: 10, paddingVertical: 3, borderWidth: 1, borderColor: color }}><Txt variant="label" style={{ color }}>{t(`ads.status.${c.status}`)}</Txt></View>
      </Row>
      {c.status === "rejected" && c.reviewReason && <Notice text={c.reviewReason} />}
      <Row gap={1.5} style={{ flexWrap: "wrap", alignItems: "flex-start" }}>
        <Metric label={t("ads.impressions")} value={fmtNum(m.impressions, locale)} />
        <Metric label={t("ads.reach")} value={fmtNum(m.reach, locale)} />
        <Metric label={t("ads.clicks")} value={fmtNum(m.clicks, locale)} />
        <Metric label={t("ads.ctr")} value={`${(m.ctr * 100).toFixed(2)}%`} />
        <Metric label={c.kind === "boost" ? `${t("ads.spent")} (${t("wallet.coins")})` : t("ads.spent")} value={`${money(m.spent)} / ${money(m.budget)}`} />
      </Row>
      <Row gap={1} style={{ flexWrap: "wrap" }}>
        {c.status === "active" && <Button small kind="secondary" title={t("ads.pause")} disabled={busy} onPress={() => act("pause")} />}
        {c.status === "paused" && <Button small kind="secondary" title={t("ads.resume")} disabled={busy} onPress={() => act("resume")} />}
        {["draft", "pending_review", "active", "paused"].includes(c.status) && <Button small kind="danger" title={t("ads.cancelCampaign")} disabled={busy} onPress={() => act("cancel")} />}
      </Row>
    </Card>
  );
}

function BoostSheet({ postId, onClose, onDone }: { postId: string; onClose: () => void; onDone: () => void }) {
  const { t, locale } = useI18n();
  const { user } = useAuth();
  const posts = useAsync(() => api<{ items: { id: string; body: string | null; type: string; visibility: string }[] }>(`/users/${user!.id}/posts`), [user?.id]);
  const [f, setF] = useState({ postId, objective: "reach", budget: "500", durationDays: "3" });
  const [key] = useState(() => uuid());
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    const budget = Number(f.budget), durationDays = Number(f.durationDays);
    if (!f.postId || !Number.isInteger(budget) || budget < 1 || !Number.isInteger(durationDays) || durationDays < 1 || durationDays > 60) return setErr(t("errors.validation_error"));
    setBusy(true); setErr(null);
    try { await api("/campaigns", { body: { kind: "boost", name: `Boost ${new Date().toISOString().slice(0, 10)}`, objective: f.objective, postId: f.postId, budget, durationDays, targeting: {}, idempotencyKey: key } }); onDone(); }
    catch (x) { setErr(errorText(x, t)); setBusy(false); }
  };
  const list = (posts.data?.items ?? []).filter((p) => p.visibility === "public");
  return (
    <Sheet title={t("ads.boost")} onClose={onClose}>
      <Txt variant="label">{t("ads.post")}</Txt>
      {posts.error ? <ErrorState error={posts.error} onRetry={posts.reload} /> : !posts.data ? <Loading /> : list.length === 0 ? <Txt variant="muted">{t("ads.noPublicPosts")}</Txt> : (
        <View style={{ gap: S(0.75) }}>
          {list.slice(0, 20).map((p) => {
            const on = f.postId === p.id;
            return (
              <Pressable key={p.id} onPress={() => setF({ ...f, postId: p.id })} accessibilityRole="radio" accessibilityState={{ checked: on }}
                style={{ flexDirection: "row", alignItems: "center", gap: S(1), padding: S(1.25), borderRadius: R.md, borderWidth: 1, borderColor: on ? C.purple : C.border, backgroundColor: on ? C.purpleSoft : C.surface2 }}>
                <View style={{ width: 22, height: 22, borderRadius: 11, borderWidth: 2, borderColor: on ? C.violet : C.faint, backgroundColor: on ? C.violet : "transparent", alignItems: "center", justifyContent: "center" }}>{on && <Icon name="check" size={14} color="#fff" />}</View>
                <Txt variant="small" numberOfLines={2} style={{ flex: 1 }}>{(p.body || p.type).slice(0, 90)}</Txt>
              </Pressable>
            );
          })}
        </View>
      )}
      <Txt variant="label">{t("ads.objective")}</Txt>
      <Row gap={1} style={{ flexWrap: "wrap" }}>{OBJECTIVES.map((o) => <Chip key={o} label={t(`ads.objectives.${o}`)} active={f.objective === o} onPress={() => setF({ ...f, objective: o })} />)}</Row>
      <Row gap={1.5} style={{ alignItems: "flex-start" }}>
        <View style={{ flex: 1 }}><Field label={`${t("ads.budget")} (${t("wallet.coins")})`} value={f.budget} onChangeText={(v) => setF({ ...f, budget: v.replace(/[^0-9]/g, "") })} keyboardType="number-pad" /></View>
        <View style={{ flex: 1 }}><Field label={t("ads.duration")} value={f.durationDays} onChangeText={(v) => setF({ ...f, durationDays: v.replace(/[^0-9]/g, "") })} keyboardType="number-pad" maxLength={2} /></View>
      </Row>
      <Txt variant="faint">{t("ads.boostNote", { n: fmtNum(Number(f.budget) || 0, locale) })}</Txt>
      {err && <Notice text={err} />}
      <Button title={t("ads.boost")} icon="megaphone" loading={busy} onPress={submit} />
    </Sheet>
  );
}

function Advertiser() {
  const { t, locale } = useI18n();
  const s = useAsync(() => api<{ advertiser: { businessName: string; status: string } | null; invoices: { id: string; number: string; amountCents: number; currency: string; createdAt: string }[] }>("/advertisers/me"), []);
  const [f, setF] = useState({ businessName: "", website: "", country: "", billingEmail: "" });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (f.businessName.trim().length < 2 || !/^[A-Za-z]{2}$/.test(f.country.trim()) || !/^\S+@\S+\.\S+$/.test(f.billingEmail.trim())) return setErr(t("errors.validation_error"));
    setBusy(true); setErr(null);
    try { await api("/advertisers", { body: { businessName: f.businessName.trim(), website: f.website.trim() || undefined, country: f.country.trim().toUpperCase(), billingEmail: f.billingEmail.trim() } }); s.reload(); }
    catch (x) { setErr(errorText(x, t)); } finally { setBusy(false); }
  };
  if (s.error) return <ErrorState error={s.error} onRetry={s.reload} />;
  if (!s.data) return <Loading />;
  const a = s.data.advertiser;
  if (a) return (
    <View style={{ gap: S(1.5) }}>
      <Card><Row style={{ justifyContent: "space-between" }}><Txt variant="bold" style={{ flex: 1 }}>{a.businessName}</Txt><Txt variant="label">{ADV_STATUS.includes(a.status) ? t(`ads.advStatus.${a.status}`) : a.status}</Txt></Row></Card>
      {s.data.invoices.length === 0 ? <Empty icon="inbox" title={t("common.empty")} /> : s.data.invoices.map((i) => (
        <Card key={i.id}><Row style={{ justifyContent: "space-between" }}><Txt variant="small">{i.number}</Txt><Txt variant="faint">{fmtDay(i.createdAt, locale)}</Txt><Txt variant="bold">{fmtMoney(i.amountCents, i.currency, locale)}</Txt></Row></Card>
      ))}
    </View>
  );
  return (
    <Card style={{ gap: S(1.5) }}>
      <Txt variant="muted">{t("ads.advertiserIntro")}</Txt>
      <Field label={t("ads.businessName")} value={f.businessName} onChangeText={(v) => setF({ ...f, businessName: v })} maxLength={120} />
      <Field label={`${t("profile.website")} · ${t("common.optional")}`} value={f.website} onChangeText={(v) => setF({ ...f, website: v })} autoCapitalize="none" keyboardType="url" autoCorrect={false} />
      <Field label={t("ads.country")} value={f.country} onChangeText={(v) => setF({ ...f, country: v.replace(/[^A-Za-z]/g, "").slice(0, 2).toUpperCase() })} placeholder="DZ" autoCapitalize="characters" maxLength={2} />
      <Field label={t("ads.billingEmail")} value={f.billingEmail} onChangeText={(v) => setF({ ...f, billingEmail: v })} autoCapitalize="none" keyboardType="email-address" autoCorrect={false} />
      {err && <Notice text={err} />}
      <Button title={t("common.create")} loading={busy} onPress={submit} />
    </Card>
  );
}
