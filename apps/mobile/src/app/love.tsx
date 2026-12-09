import { useEffect, useState } from "react";
import { Pressable, ScrollView, Switch, View, useWindowDimensions } from "react-native";
import { router } from "expo-router";
import { Image } from "expo-image";
import * as ImagePicker from "expo-image-picker";
import { fmtDay } from "@whsto/i18n";
import { abs, api, uploadUri, waitReady } from "../lib/api";
import { checkFile, fileFromAsset, getLimits } from "../lib/media";
import { errorText } from "../lib/errors";
import { useI18n } from "../lib/i18n";
import { useAsync } from "../lib/useAsync";
import { confirmAction } from "../lib/confirm";
import { C, F, FONT, G, R, S } from "../lib/theme";
import type { UserLite } from "../components/UserSearch";
import { Avatar, Button, Card, Empty, ErrorState, Field, Gradient, Header, IconButton, Loading, Notice, Row, Screen, Sheet, Txt, Verified, useToast } from "../components/ui";
import { Icon } from "../components/Icon";

type Rel = { id: string; status: "pending" | "active"; since: string | null; partner: UserLite; incoming: boolean; conversationId: string | null; memoriesCount: number; myPublicConsent: boolean; partnerPublicConsent: boolean; daysTogether: number | null };
type Memory = { id: string; title: string; note: string; happenedOn: string; kind: string; media: { urls: Record<string, string> } | null };
const today = () => new Date().toISOString().slice(0, 10);
const validDay = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) && v <= today();

function Person({ u, sub, size = 44 }: { u: UserLite; sub?: string; size?: number }) {
  return (
    <Pressable onPress={() => router.push(`/u/${u.username}`)} accessibilityRole="button" style={{ flex: 1 }}>
      <Row gap={1.25}>
        <Avatar uri={u.avatarUrl} name={u.displayName} size={size} />
        <View style={{ flex: 1 }}>
          <Row gap={0.5}><Txt variant="bold" numberOfLines={1} style={{ flexShrink: 1 }}>{u.displayName}</Txt><Verified type={u.verifiedType} /></Row>
          <Txt variant="muted" numberOfLines={1}>{sub ?? `@${u.username}`}</Txt>
        </View>
      </Row>
    </Pressable>
  );
}

/** WHSTO Love (نفس صفحة /love في الويب): علاقة بموافقة الطرفين، وذكريات خاصة، وظهور على الملف بموافقة الاثنين */
export default function Love() {
  const { t } = useI18n();
  const toast = useToast();
  const s = useAsync(() => api<{ items: Rel[] }>("/love"), []);
  const [asking, setAsking] = useState(false);
  const act = async (id: string, action: "accept" | "decline" | "end" | "cancel") => {
    if (action === "end" && !(await confirmAction(t("love.end"), "", t("love.end"), t("common.cancel")))) return;
    try { await api(`/love/${id}/${action}`, { body: {} }); s.reload(); } catch (x) { toast(errorText(x, t)); }
  };
  const adultsOnly = (s.error as { code?: string } | null)?.code === "adults_only";
  const items = s.data?.items ?? [];
  const active = items.find((r) => r.status === "active");
  return (
    <Screen>
      <Header title={t("love.title")} onBack={() => router.back()} />
      <ScrollView contentContainerStyle={{ padding: S(2), paddingTop: 0, gap: S(1.5), paddingBottom: S(6), flexGrow: 1 }}>
        <Gradient colors={G.live} style={{ borderRadius: R.lg, padding: S(2), alignItems: "center", gap: S(0.75) }}>
          <Icon name="heart" size={32} color="#fff" fill />
          <Txt variant="h2" style={{ color: "#fff", textAlign: "center" }}>{t("love.title")}</Txt>
          <Txt variant="small" style={{ color: "rgba(255,255,255,0.88)", textAlign: "center" }}>{t("love.intro")}</Txt>
        </Gradient>
        {adultsOnly ? <Empty icon="lock" title={t("love.adultsOnly")} /> : s.error ? <ErrorState error={s.error} onRetry={s.reload} /> : s.loading && !s.data ? <Loading /> : (
          <>
            {items.filter((r) => r.status === "pending").map((r) => (
              <Card key={r.id} style={{ gap: S(1.25) }}>
                <Person u={r.partner} sub={r.incoming ? t("love.incoming") : t("love.outgoing")} />
                <Row>
                  {r.incoming ? <>
                    <Button small title={t("games.accept")} onPress={() => act(r.id, "accept")} />
                    <Button small kind="secondary" title={t("admin.reject")} onPress={() => act(r.id, "decline")} />
                  </> : <Button small kind="secondary" title={t("common.cancel")} onPress={() => act(r.id, "cancel")} />}
                </Row>
              </Card>
            ))}
            {active ? <Relationship r={active} onChange={s.reload} onEnd={() => act(active.id, "end")} /> : (
              <Empty icon="heart" title={t("love.none")} sub={t("love.requestHint")} action={<Button title={t("love.request")} icon="heart" onPress={() => setAsking(true)} />} />
            )}
          </>
        )}
      </ScrollView>
      {asking && <AskSheet onClose={() => setAsking(false)} onDone={() => { setAsking(false); s.reload(); }} />}
    </Screen>
  );
}

function AskSheet({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const { t } = useI18n();
  const [q, setQ] = useState("");
  const [items, setItems] = useState<UserLite[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => {
    if (q.trim().length < 2) return;
    let live = true;
    const h = setTimeout(() => api<{ items: UserLite[] }>("/search/users", { query: { q: q.trim(), limit: "8" } }).then((r) => { if (live) setItems(r.items); }, () => {}), 250);
    return () => { live = false; clearTimeout(h); };
  }, [q]);
  const send = async (u: UserLite) => {
    setErr(null); setBusy(u.id);
    try { await api("/love/requests", { body: { userId: u.id } }); onDone(); } catch (x) { setErr(errorText(x, t)); setBusy(null); }
  };
  return (
    <Sheet title={t("love.request")} onClose={onClose}>
      <Txt variant="muted">{t("love.requestHint")}</Txt>
      <Field label={t("rooms.inviteUser")} value={q} onChangeText={setQ} autoCapitalize="none" autoCorrect={false} autoFocus icon="search" />
      {err && <Notice text={err} />}
      {(q.trim().length >= 2 ? items : []).map((u) => (
        <Pressable key={u.id} onPress={() => send(u)} disabled={!!busy} accessibilityRole="button" accessibilityLabel={`${t("love.request")}: ${u.displayName}`}
          style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: S(1.25), padding: S(1.25), borderRadius: R.md, backgroundColor: pressed ? C.surface3 : C.surface2 })}>
          <Avatar uri={u.avatarUrl} name={u.displayName} size={36} />
          <View style={{ flex: 1 }}><Txt variant="bold" numberOfLines={1}>{u.displayName}</Txt><Txt variant="faint">@{u.username}</Txt></View>
          <Icon name="heart" size={20} color={busy === u.id ? C.faint : C.pink} fill={busy === u.id} />
        </Pressable>
      ))}
    </Sheet>
  );
}

function Relationship({ r, onChange, onEnd }: { r: Rel; onChange: () => void; onEnd: () => void }) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const { width } = useWindowDimensions();
  const mem = useAsync(() => api<{ items: Memory[] }>(`/love/${r.id}/memories`), [r.id]);
  const [adding, setAdding] = useState(false);
  const [since, setSince] = useState(r.since ?? "");
  const patch = async (b: object) => { try { await api(`/love/${r.id}`, { method: "PATCH", body: b }); onChange(); return true; } catch (x) { toast(errorText(x, t)); return false; } };
  const saveSince = async () => { if (!validDay(since)) return toast(t("errors.validation_error")); if (await patch({ since })) toast(t("common.saved")); };
  const del = async (id: string) => {
    if (!(await confirmAction(t("common.delete"), "", t("common.delete"), t("common.cancel")))) return;
    try { await api(`/love/${r.id}/memories/${id}`, { method: "DELETE" }); mem.reload(); } catch (x) { toast(errorText(x, t)); }
  };
  const w = (width - S(2) * 2 - S(1.5)) / 2;
  return (
    <View style={{ gap: S(1.5) }}>
      <Card glowing style={{ gap: S(1.25), alignItems: "center" }}>
        <Avatar uri={r.partner.avatarUrl} name={r.partner.displayName} size={72} ring="story" />
        <Pressable onPress={() => router.push(`/u/${r.partner.username}`)} accessibilityRole="button"><Txt variant="title" style={{ textAlign: "center" }}>{r.partner.displayName}</Txt></Pressable>
        {r.daysTogether !== null && <Txt style={{ fontFamily: FONT.bold, fontSize: 44, lineHeight: 52, color: C.pink, textAlign: "center" }}>{r.daysTogether}</Txt>}
        <Txt variant="muted" style={{ textAlign: "center" }}>{r.since ? `${t("love.since")} ${fmtDay(r.since, locale)}` : t("love.setSince")}</Txt>
        <Row style={{ alignSelf: "stretch", alignItems: "flex-end" }}>
          <View style={{ flex: 1 }}><Field label={t("love.since")} value={since} onChangeText={setSince} placeholder="YYYY-MM-DD" keyboardType="numbers-and-punctuation" maxLength={10} autoCorrect={false} /></View>
          <Button small kind="secondary" title={t("common.save")} onPress={saveSince} disabled={since === (r.since ?? "")} style={{ marginBottom: 7 }} />
        </Row>
        {r.conversationId && <Button small kind="ghost" icon="chat" title={t("calls.message")} onPress={() => router.push(`/chat/${r.conversationId}`)} />}
        <Row style={{ alignSelf: "stretch", justifyContent: "space-between" }} gap={2}>
          <View style={{ flex: 1 }}>
            <Txt>{t("love.consent")}</Txt>
            {r.myPublicConsent && !r.partnerPublicConsent && <Txt variant="faint">{t("love.waitingPartner")}</Txt>}
          </View>
          <Switch value={r.myPublicConsent} onValueChange={(v) => { patch({ showPublicly: v }); }} trackColor={{ true: C.purple, false: C.surface2 }} thumbColor={C.text} accessibilityLabel={t("love.consent")} />
        </Row>
      </Card>
      <Row style={{ justifyContent: "space-between" }}>
        <Txt variant="title" accessibilityRole="header">{t("love.memories")}</Txt>
        <Button small kind="ghost" icon="plus" title={t("common.create")} onPress={() => setAdding(true)} />
      </Row>
      {mem.error ? <ErrorState error={mem.error} onRetry={mem.reload} /> : mem.loading && !mem.data ? <Loading /> : (mem.data?.items.length ?? 0) === 0 ? <Txt variant="faint">{t("common.empty")}</Txt> : (
        <Row gap={1.5} style={{ flexWrap: "wrap", alignItems: "flex-start" }}>
          {mem.data!.items.map((m) => (
            <Card key={m.id} padded={false} style={{ width: w, overflow: "hidden" }}>
              {m.media && <Image source={{ uri: abs(m.media.urls.md ?? Object.values(m.media.urls)[0]) }} style={{ width: "100%", aspectRatio: 4 / 3, backgroundColor: C.surface2 }} contentFit="cover" accessibilityIgnoresInvertColors />}
              <View style={{ padding: S(1.25), gap: 2 }}>
                <Row style={{ justifyContent: "space-between" }}>
                  <Txt variant="bold" numberOfLines={2} style={{ flex: 1, fontSize: F.sm }}>{m.title}</Txt>
                  <IconButton name="trash" size={16} label={t("common.delete")} onPress={() => del(m.id)} color={C.danger} />
                </Row>
                {!!m.note && <Txt variant="muted" numberOfLines={4}>{m.note}</Txt>}
                <Txt variant="faint">{fmtDay(m.happenedOn, locale)}</Txt>
              </View>
            </Card>
          ))}
        </Row>
      )}
      <Button kind="danger" title={t("love.end")} onPress={onEnd} style={{ marginTop: S(2) }} />
      {adding && <AddMemory relId={r.id} onClose={() => setAdding(false)} onDone={() => { setAdding(false); mem.reload(); }} />}
    </View>
  );
}

function AddMemory({ relId, onClose, onDone }: { relId: string; onClose: () => void; onDone: () => void }) {
  const { t } = useI18n();
  const [f, setF] = useState({ title: "", note: "", happenedOn: today() });
  const [photo, setPhoto] = useState<{ uri: string; name: string; type: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const pick = async () => {
    const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], quality: 0.9 });
    if (r.canceled) return;
    const file = fileFromAsset(r.assets[0]);
    const bad = checkFile(file, "love", await getLimits());
    if (bad) { setErr(errorText(bad, t)); return; }
    setErr(null);
    setPhoto(file);
  };
  const submit = async () => {
    if (!f.title.trim()) return setErr(t("common.required"));
    if (!validDay(f.happenedOn)) return setErr(t("errors.validation_error"));
    setBusy(true); setErr(null);
    try {
      let mediaId: string | undefined;
      if (photo) { const up = await uploadUri(photo, { purpose: "love", private: "true" }); await waitReady(up.media.id); mediaId = up.media.id; }
      await api(`/love/${relId}/memories`, { body: { ...f, title: f.title.trim(), mediaId, kind: "memory" } });
      onDone();
    } catch (x) { setErr(errorText(x, t)); setBusy(false); }
  };
  return (
    <Sheet title={t("love.memories")} onClose={onClose}>
      <Field label={t("love.memoryTitle")} value={f.title} onChangeText={(v) => setF({ ...f, title: v })} maxLength={120} />
      <Field label={t("common.date")} value={f.happenedOn} onChangeText={(v) => setF({ ...f, happenedOn: v })} placeholder="YYYY-MM-DD" keyboardType="numbers-and-punctuation" maxLength={10} />
      <Field label={t("communities.description")} value={f.note} onChangeText={(v) => setF({ ...f, note: v })} multiline maxLength={2000} />
      <Txt variant="label">{t("love.photo")} · {t("common.optional")}</Txt>
      {photo ? (
        <View>
          <Image source={{ uri: photo.uri }} style={{ width: "100%", aspectRatio: 4 / 3, borderRadius: R.md }} contentFit="cover" accessibilityIgnoresInvertColors />
          <View style={{ position: "absolute", top: S(1), end: S(1) }}><IconButton name="x" filled label={t("common.delete")} onPress={() => setPhoto(null)} /></View>
        </View>
      ) : <Button kind="secondary" icon="plus" title={t("love.photo")} onPress={pick} />}
      {err && <Notice text={err} />}
      <Button title={t("common.save")} loading={busy} onPress={submit} />
    </Sheet>
  );
}
