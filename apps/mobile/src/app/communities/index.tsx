import { useState } from "react";
import { FlatList, Pressable, Switch, View } from "react-native";
import { router } from "expo-router";
import { fmtNum } from "@whsto/i18n";
import { api } from "../../lib/api";
import { errorText } from "../../lib/errors";
import { useI18n } from "../../lib/i18n";
import { useAsync } from "../../lib/useAsync";
import { C, R, S } from "../../lib/theme";
import type { Community } from "../../components/communities";
import { Avatar, Button, Chip, Empty, ErrorState, Field, Header, IconButton, Loading, Notice, Row, Screen, Sheet, Tabs, Txt } from "../../components/ui";
import { Icon } from "../../components/Icon";

/** المجتمعات (نفس صفحة /communities في الويب): اكتشاف، مجتمعاتي، وإنشاء مجتمع بقوالب جاهزة */
export default function Communities() {
  const { t, locale, rtl } = useI18n();
  const [tab, setTab] = useState<"discover" | "mine">("discover");
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState(false);
  const s = useAsync(() => api<{ items: Community[] }>("/communities", { query: tab === "mine" ? { mine: "true" } : { q: query || undefined } }), [tab, query]);
  return (
    <Screen>
      <Header title={t("communities.title")} onBack={() => router.back()} right={<IconButton name="plus" filled label={t("communities.create")} onPress={() => setCreating(true)} />} />
      <Tabs value={tab} onChange={setTab} items={[{ key: "discover", label: t("communities.discover") }, { key: "mine", label: t("communities.mine") }]} />
      {tab === "discover" && (
        <View style={{ paddingHorizontal: S(2), paddingBottom: S(1) }}>
          <Field value={q} onChangeText={setQ} onSubmitEditing={() => setQuery(q.trim())} onBlur={() => setQuery(q.trim())} returnKeyType="search" icon="search" placeholder={t("common.search")} accessibilityLabel={t("common.search")} />
        </View>
      )}
      {s.error ? <ErrorState error={s.error} onRetry={s.reload} /> : !s.data ? <Loading /> : (
        <FlatList data={s.data.items} keyExtractor={(c) => c.id} onRefresh={s.reload} refreshing={s.loading && !!s.data}
          contentContainerStyle={{ padding: S(2), paddingTop: S(0.5), gap: S(1.25), flexGrow: 1 }}
          ListEmptyComponent={<Empty icon="users" title={t("communities.empty")} action={<Button title={t("communities.create")} icon="plus" onPress={() => setCreating(true)} />} />}
          renderItem={({ item: c }) => (
            <Pressable onPress={() => router.push(`/c/${c.slug}`)} accessibilityRole="button" accessibilityLabel={c.name}
              style={({ pressed }) => ({ backgroundColor: pressed ? C.surface2 : C.surface, borderRadius: R.lg, borderWidth: 1, borderColor: C.border, padding: S(1.5), gap: S(1) })}>
              <Row gap={1.25}>
                <Avatar uri={c.iconUrl} name={c.name} size={48} />
                <View style={{ flex: 1 }}>
                  <Txt variant="bold" numberOfLines={1}>{c.name}</Txt>
                  <Row gap={0.5}><Txt variant="faint">{fmtNum(c.memberCount, locale)} {t("communities.members")}</Txt>{c.isPrivate && <Icon name="lock" size={12} color={C.faint} />}</Row>
                </View>
                <Icon name="chevron" size={18} color={C.faint} flip={rtl} />
              </Row>
              {!!c.description && <Txt variant="muted" numberOfLines={2}>{c.description}</Txt>}
            </Pressable>
          )} />
      )}
      {creating && <CreateCommunity onClose={() => setCreating(false)} onCreated={(slug) => { setCreating(false); router.push(`/c/${slug}`); }} />}
    </Screen>
  );
}

function CreateCommunity({ onClose, onCreated }: { onClose: () => void; onCreated: (slug: string) => void }) {
  const { t } = useI18n();
  const [f, setF] = useState({ name: "", slug: "", description: "", isPrivate: false, template: "social" });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const slugOk = /^[a-z0-9-]{3,48}$/.test(f.slug);
  const submit = async () => {
    if (f.name.trim().length < 2 || !slugOk) return setErr(t("errors.validation_error"));
    setBusy(true); setErr(null);
    try { const r = await api<{ community: Community }>("/communities", { body: { ...f, name: f.name.trim() } }); onCreated(r.community.slug); }
    catch (x) { setErr(errorText(x, t)); setBusy(false); }
  };
  return (
    <Sheet title={t("communities.create")} onClose={onClose}>
      <Field label={t("communities.name")} value={f.name} onChangeText={(v) => setF({ ...f, name: v })} maxLength={80} />
      <Field label={t("communities.slug")} value={f.slug} onChangeText={(v) => setF({ ...f, slug: v.toLowerCase().replace(/[^a-z0-9-]/g, "") })} autoCapitalize="none" autoCorrect={false} maxLength={48}
        error={f.slug && !slugOk ? t("communities.slugHint") : null} hint={t("communities.slugHint")} style={{ writingDirection: "ltr" }} />
      <Field label={t("communities.description")} value={f.description} onChangeText={(v) => setF({ ...f, description: v })} multiline maxLength={1000} />
      <Txt variant="label">{t("communities.template")}</Txt>
      <Row gap={1} style={{ flexWrap: "wrap" }}>{["social", "gaming", "study", "creators"].map((k) => <Chip key={k} label={t(`communities.templates.${k}`)} active={f.template === k} onPress={() => setF({ ...f, template: k })} />)}</Row>
      <Row style={{ justifyContent: "space-between" }}>
        <Txt style={{ flex: 1 }}>{t("communities.privateC")}</Txt>
        <Switch value={f.isPrivate} onValueChange={(v) => setF({ ...f, isPrivate: v })} trackColor={{ true: C.purple, false: C.surface2 }} thumbColor={C.text} accessibilityLabel={t("communities.privateC")} />
      </Row>
      {err && <Notice text={err} />}
      <Button title={t("common.create")} loading={busy} onPress={submit} />
    </Sheet>
  );
}
