import { useState } from "react";
import { ScrollView, View } from "react-native";
import { router } from "expo-router";
import * as DocumentPicker from "expo-document-picker";
import { fmtDate } from "@whsto/i18n";
import { api, uploadUri, waitReady } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { errorText } from "../lib/errors";
import { useAsync } from "../lib/useAsync";
import { Button, Card, Chip, ErrorState, Field, Header, Loading, Notice, Row, Screen, Txt, Verified } from "../components/ui";
import { txt, typeOf, useVerificationTypes } from "../lib/verification";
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
  const types = useVerificationTypes().filter((x) => x.requestable);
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
