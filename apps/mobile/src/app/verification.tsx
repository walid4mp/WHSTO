import { useRef, useState } from "react";
import { ScrollView, View } from "react-native";
import { router } from "expo-router";
import * as DocumentPicker from "expo-document-picker";
import { fmtDate } from "@whsto/i18n";
import { api, uploadUri, waitReady } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { errorText } from "../lib/errors";
import { useAsync } from "../lib/useAsync";
import { Button, Card, Chip, ErrorState, Field, Header, Loading, Notice, Row, Screen, Txt, Verified } from "../components/ui";
import { BENEFIT_KEYS, loadVerificationTypes, purchaseKey, txt, typeOf, useVerificationTypes, type VerificationType } from "../lib/verification";
import { PlansCard } from "../components/Plans";
import { confirmAction } from "../lib/confirm";
import { Icon } from "../components/Icon";
import { C } from "../lib/theme";
import { S } from "../lib/theme";

type Req = { id: string; category: string; status: string; createdAt: string; decisionReason?: string | null };
type Me = { items: Req[]; current: { type: string; since: string | null; until: string | null } | null };
const DOC_KINDS = ["id_card", "passport", "driver_license", "business_registration", "official_letter", "other"] as const;

/**
 * طلب التوثيق من التطبيق (مطابق لصفحة الإعدادات في الموقع): الأنواع وشروطها من الخادم،
 * الوثائق تُرفع خاصة (لا يراها إلا المراجع المخوّل)، والتوثيق لا يُشترى.
 */
export default function VerificationScreen() {
  const { t, locale } = useI18n();
  const s = useAsync(() => api<Me>("/verification/me"), []);
  const all = useVerificationTypes();
  const types = all.filter((x) => x.requestable);
  const paid = all.filter((x) => x.purchasable);
  const [f, setF] = useState({ category: "creator", legalName: "", country: "", links: "", notes: "" });
  const [kind, setKind] = useState<(typeof DOC_KINDS)[number]>("id_card");
  const [docs, setDocs] = useState<Array<{ uri: string; name: string; type: string }>>([]);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const sel = typeOf(f.category);
  const pick = async () => {
    const r = await DocumentPicker.getDocumentAsync({ type: ["image/*", "application/pdf"], multiple: true, copyToCacheDirectory: true });
    if (r.canceled) return;
    setDocs(r.assets.slice(0, 6).map((a) => ({ uri: a.uri, name: a.name, type: a.mimeType ?? "application/octet-stream" })));
  };
  const submit = async () => {
    setErr(null);
    if (f.legalName.trim().length < 2 || !/^[A-Za-z]{2}$/.test(f.country) || docs.length === 0) return setErr(t("errors.validation_error"));
    setBusy(true);
    try {
      const documents = [];
      for (const d of docs) { const m = await uploadUri(d, { purpose: "verification", private: "true" }); await waitReady(m.media.id); documents.push({ mediaId: m.media.id, kind }); }
      await api("/verification", { body: { category: f.category, legalName: f.legalName.trim(), country: f.country.toUpperCase(), links: f.links.split(/\s+/).filter(Boolean), notes: f.notes, documents } });
      setDocs([]); await s.reload();
    } catch (e) { setErr(errorText(e, t)); } finally { setBusy(false); }
  };
  const d = s.data;
  const open = d?.items.find((r) => ["pending", "needs_info"].includes(r.status));
  return (
    <Screen>
      <Header title={t("settings.verification")} onBack={() => router.back()} />
      <ScrollView contentContainerStyle={{ padding: S(2), gap: S(1.5), paddingBottom: S(6) }} keyboardShouldPersistTaps="handled">
        <Notice kind="info" text={t("settings.verificationNote")} />
        {d && <PlansCard verified={!!d.current} onChanged={() => void s.reload()} />}
        {paid.map((p) => <PremiumCard key={p.key} type={p} current={s.data?.current ?? null} onDone={() => { void s.reload(); void loadVerificationTypes(true); }} />)}
        <SupportCard />
        {s.loading && !d ? <Loading /> : s.error && !d ? <ErrorState error={s.error} onRetry={s.reload} /> : d && <>
          {d.current && (
            <Card><Row gap={1} testID="verif-current">
              <Verified type={d.current.type} size={30} />
              <View style={{ flex: 1 }}>
                <Txt variant="bold">{txt(typeOf(d.current.type)?.name, locale) || d.current.type}</Txt>
                <Txt variant="muted">{d.current.since ? t("verif.since", { date: fmtDate(d.current.since, locale) }) : ""}{d.current.until ? ` · ${t("verif.until", { date: fmtDate(d.current.until, locale) })}` : ` · ${t("verif.permanent")}`}</Txt>
              </View>
            </Row></Card>
          )}
          {d.items.map((r) => (
            <Card key={r.id}><Row style={{ justifyContent: "space-between" }}>
              <Txt>{txt(typeOf(r.category)?.name, locale) || r.category} · {fmtDate(r.createdAt, locale)}</Txt>
              <Txt variant="bold" testID="verif-req-status">{t(`settings.verStatus.${r.status}`)}</Txt>
            </Row>{!!r.decisionReason && ["rejected", "needs_info"].includes(r.status) && <Txt variant="muted">{r.decisionReason}</Txt>}</Card>
          ))}
          {!open && !d.current && (
            <Card style={{ gap: S(1.25) }}>
              <Txt variant="bold">{t("verif.buy.reviewTitle")}</Txt>
              <Txt variant="label">{t("settings.verCategory")}</Txt>
              <Row gap={0.75} style={{ flexWrap: "wrap" }}>{types.map((x) => <Chip key={x.key} label={txt(x.name, locale)} active={f.category === x.key} onPress={() => setF({ ...f, category: x.key })} />)}</Row>
              {sel && <Row gap={1} style={{ alignItems: "flex-start" }} testID="verif-type-info"><Verified type={sel.key} size={28} /><View style={{ flex: 1, gap: 4 }}><Txt>{txt(sel.description, locale)}</Txt><Txt variant="muted">{t("verif.requirements")}: {txt(sel.requirements, locale)}</Txt></View></Row>}
              <Field label={t("settings.legalName")} maxLength={140} value={f.legalName} onChangeText={(v) => setF({ ...f, legalName: v })} testID="verif-legal" />
              <Field label={t("ads.country")} maxLength={2} autoCapitalize="characters" placeholder="DZ" value={f.country} onChangeText={(v) => setF({ ...f, country: v })} testID="verif-country" />
              <Field label={t("settings.links")} hint={t("common.optional")} multiline autoCapitalize="none" value={f.links} onChangeText={(v) => setF({ ...f, links: v })} />
              <Txt variant="label">{t("settings.documents")}</Txt>
              <Txt variant="muted">{t("settings.documentsHint")}</Txt>
              <Row gap={0.75} style={{ flexWrap: "wrap" }}>{DOC_KINDS.map((k) => <Chip key={k} label={t(`settings.docKind.${k}`)} active={kind === k} onPress={() => setKind(k)} />)}</Row>
              <Button kind="secondary" icon="file" title={docs.length ? `${docs.length} ✓` : t("settings.documents")} onPress={pick} testID="verif-pick" />
              {err && <Notice text={err} />}
              <Button title={busy ? t("common.loading") : t("common.send")} disabled={busy} onPress={submit} testID="verif-submit" />
            </Card>
          )}
        </>}
      </ScrollView>
    </Screen>
  );
}


/** شراء «موثّق WHSTO» بعملات المحفظة (العملات في نسخة المتجر تُشترى عبر Google Play فقط) */
function PremiumCard({ type, current, onDone }: { type: VerificationType; current: { type: string; until: string | null } | null; onDone: () => void }) {
  const { t, locale } = useI18n();
  const wallet = useAsync(() => api<{ wallet: { coins: number } }>("/wallet"), []);
  const [months, setMonths] = useState(1);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const keyRef = useRef(purchaseKey());
  const price = type.priceCoins ?? 0, total = price * months, bal = wallet.data?.wallet.coins ?? 0;
  const mine = current?.type === type.key;
  if (current && (!mine || !current.until)) return null;
  const buy = async () => {
    setMsg(null);
    if (!(await confirmAction(t("verif.buy.title"), t("verif.buy.confirm", { n: total }), t("common.confirm"), t("common.cancel")))) return;
    setBusy(true);
    try {
      const r = await api<{ current: { until: string } }>("/verification/purchase", { body: { type: type.key, months, idempotencyKey: keyRef.current } });
      keyRef.current = purchaseKey();
      setMsg({ ok: true, text: t("verif.buy.done", { date: fmtDate(r.current.until, locale) }) });
      void wallet.reload(); onDone();
    } catch (e) { setMsg({ ok: false, text: errorText(e, t) }); } finally { setBusy(false); }
  };
  return (
    <Card style={{ gap: S(1.25), borderColor: type.color, borderWidth: 1.5 }} glowing>
      <Row gap={1} style={{ justifyContent: "space-between" }}>
        <Row gap={1} style={{ flex: 1 }}><Verified type={type.key} size={32} /><View style={{ flex: 1 }}><Txt variant="bold" style={{ fontSize: 18 }}>{txt(type.name, locale) || t("verif.buy.title")}</Txt><Txt variant="muted">{t("verif.buy.perMonth", { n: price })}</Txt></View></Row>
        <Txt variant="bold" style={{ color: C.gold }}>{t("verif.buy.tag")}</Txt>
      </Row>
      <Txt>{txt(type.description, locale)}</Txt>
      <Txt variant="label">{t("verif.buy.benefits")}</Txt>
      {BENEFIT_KEYS.filter((k) => type.benefits[k]).map((k) => <Row key={k} gap={0.75}><Icon name="check" size={16} color={C.gold} /><Txt style={{ flex: 1 }}>{t(`verif.b.${k}`)}</Txt></Row>)}
      {mine && current?.until && <Notice kind="info" text={t("verif.buy.active", { date: fmtDate(current.until, locale) })} />}
      <Row gap={0.75} style={{ flexWrap: "wrap" }}>{[1, 3, 12].map((m) => <Chip key={m} label={m === 1 ? t("verif.buy.month1") : m === 12 ? t("verif.buy.year") : t("verif.buy.months", { n: m })} active={months === m} onPress={() => setMonths(m)} />)}</Row>
      <Row style={{ justifyContent: "space-between" }}><Txt variant="bold" testID="premium-total">{t("verif.buy.total", { n: total })}</Txt><Txt variant="muted">{t("verif.buy.balance", { n: bal })}</Txt></Row>
      {wallet.data && bal < total && <Notice text={t("verif.buy.low")} />}
      {msg && <Notice kind={msg.ok ? "success" : "error"} text={msg.text} />}
      <Button kind="gold" title={busy ? t("common.loading") : mine ? t("verif.buy.renew") : t("verif.buy.cta")} disabled={busy || !wallet.data || bal < total} onPress={buy} testID="premium-buy" />
      {wallet.data && bal < total && <Button kind="secondary" icon="wallet" title={t("verif.buy.topUp")} onPress={() => router.push("/wallet")} />}
    </Card>
  );
}

/** الدعم عبر البريد: الموثّقون بميزة prioritySupport في قائمة الأولوية */
function SupportCard() {
  const { t, locale } = useI18n();
  const s = useAsync(() => api<{ priority: boolean; items: Array<{ id: string; ref: string; subject: string; status: string; reply: string | null; createdAt: string }> }>("/support/requests"), []);
  const [f, setF] = useState({ subject: "", body: "" });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const send = async () => {
    setMsg(null);
    if (f.subject.trim().length < 3 || f.body.trim().length < 10) return setMsg({ ok: false, text: t("errors.validation_error") });
    setBusy(true);
    try {
      const r = await api<{ request: { ref: string } }>("/support/requests", { body: { subject: f.subject.trim(), body: f.body.trim() } });
      setMsg({ ok: true, text: t("support.sent", { ref: r.request.ref }) }); setF({ subject: "", body: "" }); void s.reload();
    } catch (e) { setMsg({ ok: false, text: errorText(e, t) }); } finally { setBusy(false); }
  };
  return (
    <Card style={{ gap: S(1.25) }}>
      <Row style={{ justifyContent: "space-between" }}><Txt variant="bold" style={{ fontSize: 17 }}>{t("support.title")}</Txt>{s.data?.priority && <Txt variant="bold" style={{ color: C.gold }}>{t("support.prio")}</Txt>}</Row>
      <Txt variant="muted">{s.data?.priority ? t("support.priority") : t("support.normal")}</Txt>
      <Field label={t("support.subject")} maxLength={140} value={f.subject} onChangeText={(v) => setF({ ...f, subject: v })} testID="support-subject" />
      <Field label={t("support.body")} multiline maxLength={4000} value={f.body} onChangeText={(v) => setF({ ...f, body: v })} testID="support-body" />
      {msg && <Notice kind={msg.ok ? "success" : "error"} text={msg.text} />}
      <Button icon="send" title={busy ? t("common.loading") : t("support.send")} disabled={busy} onPress={send} testID="support-send" />
      {!!s.data?.items.length && <View style={{ gap: S(1) }}>
        <Txt variant="label">{t("support.mine")}</Txt>
        {s.data.items.map((r) => <View key={r.id} style={{ gap: 4, borderTopWidth: 1, borderTopColor: C.border, paddingTop: S(1) }}>
          <Row style={{ justifyContent: "space-between" }}><Txt style={{ flex: 1 }}>#{r.ref} · {r.subject}</Txt><Txt variant="bold">{t(`support.st.${r.status}`)}</Txt></Row>
          <Txt variant="muted">{fmtDate(r.createdAt, locale)}</Txt>
          {!!r.reply && <Notice kind="info" text={`${t("support.reply")}: ${r.reply}`} />}
        </View>)}
      </View>}
    </Card>
  );
}
