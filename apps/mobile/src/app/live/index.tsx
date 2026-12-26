import { useCallback, useEffect, useState } from "react";
import { FlatList, Pressable, RefreshControl, Switch, View } from "react-native";
import { router, useFocusEffect } from "expo-router";
import { fmtNum } from "@whsto/i18n";
import { api } from "../../lib/api";
import { errorText } from "../../lib/errors";
import { useI18n } from "../../lib/i18n";
import { useAsync } from "../../lib/useAsync";
import { C, G, R, S } from "../../lib/theme";
import { Avatar, Button, Card, Empty, ErrorState, Field, Gradient, Header, IconButton, Loading, Notice, Row, Screen, Sheet, Txt } from "../../components/ui";
import { Icon } from "../../components/Icon";
import type { LiveT } from "../../components/live";

/** قائمة البثوث المباشرة العامة وبدء بث جديد (نفس الويب) */
export default function LiveList() {
  const { t, locale } = useI18n();
  const [creating, setCreating] = useState(false);
  const s = useAsync(() => api<{ items: LiveT[] }>("/live"), []);
  useFocusEffect(useCallback(() => { s.reload(); }, [])); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const iv = setInterval(s.reload, 30_000); return () => clearInterval(iv); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const items = s.data?.items ?? [];
  return (
    <Screen>
      <Header title={t("live.title")} onBack={() => router.back()} right={<IconButton name="plus" filled label={t("live.goLive")} onPress={() => setCreating(true)} />} />
      {s.error && !s.data ? <ErrorState error={s.error} onRetry={s.reload} /> : s.loading && !s.data ? <Loading /> : (
        <FlatList data={items} keyExtractor={(l) => l.id} numColumns={2} columnWrapperStyle={{ gap: S(1.5) }}
          contentContainerStyle={{ padding: S(2), gap: S(1.5), flexGrow: 1 }}
          refreshControl={<RefreshControl refreshing={s.loading && !!s.data} onRefresh={s.reload} tintColor={C.violet} />}
          ListEmptyComponent={<Empty icon="live" title={t("live.empty")} action={<Button small title={t("live.goLive")} icon="live" onPress={() => setCreating(true)} />} />}
          renderItem={({ item: l }) => (
            <Pressable style={{ flex: 1 / 2 }} onPress={() => router.push(`/live/${l.id}`)} accessibilityRole="button" accessibilityLabel={`${l.title} — ${l.host.displayName}`}>
              {({ pressed }) => (
                <Card padded={false} style={{ overflow: "hidden", opacity: pressed ? 0.85 : 1 }}>
                  <Gradient colors={G.live} style={{ height: 150, padding: S(1), justifyContent: "space-between" }}>
                    <Row style={{ justifyContent: "space-between" }}>
                      <Row gap={0.5}>
                        <View style={{ backgroundColor: C.danger, borderRadius: R.pill, paddingHorizontal: S(1), paddingVertical: 2 }}><Txt variant="faint" style={{ color: "#fff" }}>● {t("live.nowLive")}</Txt></View>
                        {l.featured && <View style={{ backgroundColor: C.gold, borderRadius: R.pill, paddingHorizontal: S(1), paddingVertical: 2 }}><Txt variant="faint" style={{ color: "#1a1300", fontWeight: "700" }}>{t("live.featured")}</Txt></View>}
                      </Row>
                      <Row gap={0.5} style={{ backgroundColor: "rgba(0,0,0,0.45)", borderRadius: R.pill, paddingHorizontal: S(1), paddingVertical: 2 }}>
                        <Icon name="eye" size={13} color="#fff" /><Txt variant="faint" style={{ color: "#fff" }}>{fmtNum(l.viewers, locale)}</Txt>
                      </Row>
                    </Row>
                    <View style={{ alignItems: "center" }}><Avatar uri={l.host.avatarUrl} name={l.host.displayName} size={56} ring="live" /></View>
                  </Gradient>
                  <View style={{ padding: S(1.25), gap: 2 }}>
                    <Txt variant="bold" numberOfLines={1}>{l.title}</Txt>
                    <Txt variant="faint" numberOfLines={1}>{l.host.displayName}</Txt>
                  </View>
                </Card>
              )}
            </Pressable>
          )} />
      )}
      {creating && <GoLive onClose={() => setCreating(false)} onCreated={(id) => { setCreating(false); router.push(`/live/${id}`); }} />}
    </Screen>
  );
}

function GoLive({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const { t } = useI18n();
  const [title, setTitle] = useState("");
  const [isPrivate, setPrivate] = useState(false);
  const [allowGifts, setGifts] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (!title.trim()) return setErr(t("common.required"));
    setBusy(true); setErr(null);
    try { const r = await api<{ live: LiveT }>("/live", { body: { title: title.trim(), isPrivate, allowGifts } }); onCreated(r.live.id); }
    catch (x) { setErr(errorText(x, t)); setBusy(false); }
  };
  return (
    <Sheet title={t("live.goLive")} onClose={onClose}>
      <Field label={t("live.titleField")} value={title} onChangeText={setTitle} maxLength={140} autoFocus returnKeyType="go" onSubmitEditing={submit} />
      <Row style={{ justifyContent: "space-between" }}>
        <Row gap={1} style={{ flex: 1 }}><Icon name="lock" size={18} color={C.muted} /><Txt>{t("live.privateLive")}</Txt></Row>
        <Switch value={isPrivate} onValueChange={setPrivate} trackColor={{ true: C.purple, false: C.surface2 }} thumbColor={C.text} accessibilityLabel={t("live.privateLive")} />
      </Row>
      <Row style={{ justifyContent: "space-between" }}>
        <Row gap={1} style={{ flex: 1 }}><Icon name="gift" size={18} color={C.muted} /><Txt>{t("live.allowGifts")}</Txt></Row>
        <Switch value={allowGifts} onValueChange={setGifts} trackColor={{ true: C.purple, false: C.surface2 }} thumbColor={C.text} accessibilityLabel={t("live.allowGifts")} />
      </Row>
      {err && <Notice text={err} />}
      <Button title={t("live.goLive")} icon="live" loading={busy} disabled={busy} onPress={submit} full />
      <View style={{ height: S(1) }} />
    </Sheet>
  );
}
