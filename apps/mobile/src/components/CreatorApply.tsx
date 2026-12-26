/** طلب الانضمام إلى استوديو المبدعين (التطبيق): الشروط، النموذج الكامل، حالة الطلب والرد على طلب المعلومات — نفس منطق الموقع */
import { useState } from "react";
import { Switch, View } from "react-native";
import { fmtDate, fmtNum } from "@whsto/i18n";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";
import { errorText } from "../lib/errors";
import { useI18n } from "../lib/i18n";
import { useAsync } from "../lib/useAsync";
import { C, R, S } from "../lib/theme";
import { Button, Card, Chip, ErrorState, Field, Gradient, Loading, Notice, Row, Txt, useToast } from "./ui";
import { Icon } from "./Icon";

type Check = { value: unknown; required: unknown; ok: boolean };
type Elig = { eligible: boolean; checks: Record<string, Check>; stats: { followers: number; views: number; posts: number; accountAgeDays: number; country: string | null }; autoApprove: boolean; extra: string | null };
type App = { id: string; status: string; category: string; displayName: string; infoRequest: string | null; infoResponse: string | null; decisionReason: string | null; createdAt: string; decidedAt: string | null };
type Membership = { status: string } | null;
const CATEGORIES = ["entertainment", "education", "gaming", "music", "sports", "lifestyle", "tech", "news", "art", "other"];
const color = (s: string) => (s === "approved" ? C.success : s === "rejected" ? C.danger : s === "needs_info" ? C.gold : C.violet);

function CheckList({ checks }: { checks: Record<string, Check> }) {
  const { t, locale } = useI18n();
  const show = (v: unknown) => (typeof v === "boolean" ? (v ? t("common.yes") : t("common.no")) : Array.isArray(v) ? v.join(", ") : typeof v === "number" ? fmtNum(v, locale) : typeof v === "string" ? v : "—");
  return (
    <View testID="creator-checks" style={{ gap: S(0.75) }}>
      {Object.entries(checks).map(([k, c]) => (
        <Row key={k} style={{ justifyContent: "space-between" }}>
          <Row gap={0.75} style={{ flex: 1 }}><Icon name={c.ok ? "check" : "x"} size={16} color={c.ok ? C.success : C.danger} /><Txt variant="small" style={{ flex: 1 }}>{t(`idn.creator.checks.${k}`)}</Txt></Row>
          <Txt variant={c.ok ? "small" : "muted"}>{typeof c.value === "boolean" ? show(c.value) : `${show(c.value)} / ${show(c.required)}`}</Txt>
        </Row>
      ))}
    </View>
  );
}

export function CreatorApply({ onChanged }: { onChanged: () => void }) {
  const { t, locale } = useI18n();
  const { user } = useAuth();
  const toast = useToast();
  const st = useAsync(() => api<{ application: App | null; membership: Membership }>("/creator/application"), []);
  const elig = useAsync(() => api<Elig>("/creator/eligibility"), []);
  const [f, setF] = useState({ displayName: user?.displayName ?? "", profileUrl: user ? `https://www.whsto.com/WHSTO.SOCIAL/u/${user.username}` : "", category: "entertainment", activity: "", description: "", terms: false });
  const [reply, setReply] = useState("");
  const [busy, setBusy] = useState(false);
  const [again, setAgain] = useState(false);
  const run = async (fn: () => Promise<unknown>, msg?: string) => {
    setBusy(true);
    try { await fn(); if (msg) toast(msg); st.reload(); elig.reload(); onChanged(); } catch (x) { toast(errorText(x, t)); } finally { setBusy(false); }
  };
  const submit = () => run(() => api("/creator/apply", { body: { displayName: f.displayName.trim(), profileUrl: f.profileUrl.trim(), category: f.category, activity: f.activity.trim(), description: f.description.trim(), acceptTerms: true } }).then(() => setAgain(false)), t("idn.creator.submitted"));
  const valid = !!f.displayName.trim() && /^https?:\/\//.test(f.profileUrl.trim()) && f.activity.trim().length >= 10 && f.description.trim().length >= 10 && f.terms;
  const area = { minHeight: 90, textAlignVertical: "top" as const, paddingTop: S(1.5) };

  const body = () => {
    if (st.error && !st.data) return <ErrorState error={st.error} onRetry={st.reload} />;
    if (!st.data) return <Loading />;
    const { application: a, membership: m } = st.data;
    if (m?.status === "suspended" || m?.status === "revoked") return <Notice text={t(m.status === "suspended" ? "idn.creator.suspended" : "idn.creator.revoked")} />;
    const open = !!a && ["new", "in_review", "needs_info"].includes(a.status);
    if (a && (open || (!again && a.status !== "withdrawn"))) return (
      <View testID="creator-status" style={{ gap: S(1) }}>
        <Row style={{ justifyContent: "space-between" }}>
          <Txt variant="muted">{t("idn.creator.statusTitle")}</Txt>
          <View testID="creator-status-badge" style={{ paddingHorizontal: 10, paddingVertical: 3, borderRadius: R.pill, backgroundColor: color(a.status) + "26", borderWidth: 1, borderColor: color(a.status) + "66" }}>
            <Txt variant="small" style={{ color: color(a.status) }}>{t(`idn.creator.status.${a.status}`)}</Txt>
          </View>
        </Row>
        <Txt variant="faint">{a.category} · {fmtDate(a.createdAt, locale)}{a.decidedAt ? ` → ${fmtDate(a.decidedAt, locale)}` : ""}</Txt>
        {a.decisionReason && <Txt variant="small"><Txt variant="bold">{t("idn.creator.reason")}: </Txt>{a.decisionReason}</Txt>}
        {a.status === "needs_info" && <>
          <Notice kind="info" text={`${t("idn.creator.infoRequested")}: ${a.infoRequest ?? ""}`} />
          <Field label={t("idn.creator.respond")} value={reply} onChangeText={setReply} multiline maxLength={2000} style={area} testID="creator-reply" />
          <Button small title={t("idn.creator.respondSend")} disabled={busy || reply.trim().length < 3} onPress={() => run(() => api(`/creator/application/${a.id}/respond`, { body: { response: reply.trim() } }).then(() => setReply("")))} testID="creator-reply-send" />
        </>}
        {open && <Button small kind="ghost" title={t("idn.creator.withdraw")} disabled={busy} onPress={() => run(() => api(`/creator/application/${a.id}/withdraw`, { method: "POST" }))} testID="creator-withdraw" />}
        {a.status === "rejected" && <Button small kind="ghost" title={t("idn.creator.applyAgain")} onPress={() => setAgain(true)} />}
      </View>
    );
    if (elig.error && !elig.data) return <ErrorState error={elig.error} onRetry={elig.reload} />;
    if (!elig.data) return <Loading />;
    const e = elig.data;
    return (
      <View style={{ gap: S(1.5) }}>
        <Txt variant="bold">{t("idn.creator.eligibility")}</Txt>
        <CheckList checks={e.checks} />
        {e.extra && <Txt variant="small"><Txt variant="bold">{t("idn.creator.extra")}: </Txt>{e.extra}</Txt>}
        <View testID="creator-eligible"><Notice kind={e.eligible ? "success" : "info"} text={`${e.eligible ? t("idn.creator.eligible") : t("idn.creator.notEligible")} · ${e.autoApprove ? t("idn.creator.auto") : t("idn.creator.manual")}`} /></View>
        {e.eligible && <>
          <Field label={t("idn.creator.form.displayName")} value={f.displayName} onChangeText={(x) => setF({ ...f, displayName: x })} maxLength={64} />
          <Txt variant="label">{t("idn.creator.form.category")}</Txt>
          <Row gap={1} style={{ flexWrap: "wrap" }} testID="creator-category">
            {CATEGORIES.map((c) => <Chip key={c} label={c} active={f.category === c} onPress={() => setF({ ...f, category: c })} />)}
          </Row>
          <Field label={t("idn.creator.form.profileUrl")} value={f.profileUrl} onChangeText={(x) => setF({ ...f, profileUrl: x })} autoCapitalize="none" keyboardType="url" maxLength={300} style={{ writingDirection: "ltr" }} />
          <Row gap={2} style={{ flexWrap: "wrap" }}>
            <Txt variant="muted">{t("idn.creator.checks.followers")}: <Txt variant="bold">{fmtNum(e.stats.followers, locale)}</Txt></Txt>
            <Txt variant="muted">{t("idn.creator.checks.views")}: <Txt variant="bold">{fmtNum(e.stats.views, locale)}</Txt></Txt>
            <Txt variant="muted">{t("idn.creator.checks.posts")}: <Txt variant="bold">{fmtNum(e.stats.posts, locale)}</Txt></Txt>
          </Row>
          <Field label={t("idn.creator.form.activity")} value={f.activity} onChangeText={(x) => setF({ ...f, activity: x })} multiline maxLength={1000} style={area} testID="creator-activity" />
          <Field label={t("idn.creator.form.description")} value={f.description} onChangeText={(x) => setF({ ...f, description: x })} multiline maxLength={600} style={area} testID="creator-description" />
          <Row gap={1.5} style={{ alignItems: "flex-start" }}>
            <Switch value={f.terms} onValueChange={(x) => setF({ ...f, terms: x })} trackColor={{ true: C.purple, false: C.surface2 }} thumbColor={C.text} accessibilityLabel={t("idn.creator.form.terms")} testID="creator-terms" />
            <Txt variant="small" style={{ flex: 1 }}>{t("idn.creator.form.terms")}</Txt>
          </Row>
          <Button title={t("idn.creator.submit")} loading={busy} disabled={busy || !valid} onPress={submit} testID="creator-submit" />
        </>}
      </View>
    );
  };

  return (
    <Card style={{ gap: S(1.5) }}>
      <View testID="creator-apply" style={{ gap: S(1.5) }}>
        <Row gap={1.5}>
          <Gradient colors={["#6d28d9", "#1e1b4b"]} style={{ width: 44, height: 44, borderRadius: 14, alignItems: "center", justifyContent: "center" }}><Icon name="star" size={22} color={C.gold} /></Gradient>
          <View style={{ flex: 1 }}><Txt variant="title" accessibilityRole="header">{t("idn.creator.join")}</Txt><Txt variant="muted">{t("idn.creator.intro")}</Txt></View>
        </Row>
        {body()}
      </View>
    </Card>
  );
}
