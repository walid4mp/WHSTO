import { useCallback, useEffect, useState } from "react";
import { FlatList, Pressable, View } from "react-native";
import { Image } from "expo-image";
import { router, Stack } from "expo-router";
import { abs, api } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { errorText } from "../lib/errors";
import { C, R, S } from "../lib/theme";
import { Button, Empty, ErrorState, Loading, Row, Screen, Txt, useToast } from "../components/ui";
import { Icon } from "../components/Icon";

type Draft = { id: string; body: string; updatedAt: string; media: { urls: Record<string, string>; durationMs?: number | null } | null };

/** مسودات الريلز: محفوظة على الخادم، فتظهر على كل أجهزة المستخدم وعلى الموقع */
export default function ReelDrafts() {
  const { t, locale } = useI18n();
  const toast = useToast();
  const [items, setItems] = useState<Draft[] | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const load = useCallback(() => { setErr(null); api<{ items: Draft[] }>("/me/reel-drafts").then((r) => setItems(r.items), setErr); }, []);
  useEffect(load, [load]);
  const del = async (id: string) => {
    try { await api(`/me/reel-drafts/${id}`, { method: "DELETE" }); setItems((l) => l?.filter((d) => d.id !== id) ?? null); toast(t("re.draftDeleted")); }
    catch (e) { toast(errorText(e, t)); }
  };
  return (
    <Screen>
      <Stack.Screen options={{ title: t("re.drafts") }} />
      {err ? <ErrorState error={err} onRetry={load} /> : !items ? <Loading /> : (
        <FlatList data={items} keyExtractor={(d) => d.id} contentContainerStyle={{ padding: S(2), gap: S(1.5) }}
          ListEmptyComponent={<Empty icon="video" title={t("re.draftsEmpty")} />}
          renderItem={({ item: d }) => (
            <Pressable onPress={() => router.push({ pathname: "/reel-new", params: { draft: d.id } })} accessibilityRole="button" testID="reel-draft"
              style={{ flexDirection: "row", gap: S(1.5), padding: S(1), borderRadius: R.md, backgroundColor: C.surface, borderWidth: 1, borderColor: C.border }}>
              <View style={{ width: 64, height: 112, borderRadius: R.sm, overflow: "hidden", backgroundColor: "#000", alignItems: "center", justifyContent: "center" }}>
                {d.media?.urls.poster ? <Image source={{ uri: abs(d.media.urls.poster) }} style={{ width: 64, height: 112 }} contentFit="cover" /> : <Icon name="video" size={24} color={C.faint} />}
              </View>
              <View style={{ flex: 1, gap: 4, justifyContent: "center" }}>
                <Txt numberOfLines={2}>{d.body || t("re.title")}</Txt>
                <Txt variant="faint">{new Date(d.updatedAt).toLocaleString(locale)}</Txt>
                <Row><Button small kind="ghost" icon="trash" title={t("re.deleteDraft")} onPress={() => del(d.id)} testID="reel-draft-delete" /></Row>
              </View>
            </Pressable>
          )} />
      )}
    </Screen>
  );
}
