import { useCallback, useRef, useState } from "react";
import { Pressable, ScrollView, Share, View } from "react-native";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { fmtNum } from "@whsto/i18n";
import { api } from "../../../lib/api";
import { WEB_URL } from "../../../lib/config";
import { errorText } from "../../../lib/errors";
import { useI18n } from "../../../lib/i18n";
import { useAsync } from "../../../lib/useAsync";
import { confirmAction } from "../../../lib/confirm";
import { C, R, S } from "../../../lib/theme";
import { channelIcon, type Channel, type CommunityDetail } from "../../../components/communities";
import { Avatar, Button, Empty, ErrorState, Header, IconButton, Loading, Row, Screen, Txt, useToast } from "../../../components/ui";
import { Icon } from "../../../components/Icon";

/** صفحة المجتمع (نفس /c/:id في الويب): الانضمام والمغادرة والدعوة، وقائمة القنوات النصية والصوتية */
export default function CommunityScreen() {
  const { t, locale, rtl } = useI18n();
  const toast = useToast();
  const { id = "" } = useLocalSearchParams<{ id: string }>();
  const s = useAsync(() => api<CommunityDetail>(`/communities/${encodeURIComponent(id)}`), [id]);
  const [busy, setBusy] = useState(false);
  // عدد المتصلين بالقنوات الصوتية يتغير أثناء التصفح: يُحدَّث عند العودة إلى الشاشة
  const { reload } = s;
  const firstFocus = useRef(true);
  useFocusEffect(useCallback(() => { if (firstFocus.current) { firstFocus.current = false; return; } reload(); }, [reload]));
  const d = s.data;
  const isMember = d?.membership?.status === "member" || !!d?.membership?.isOwner;
  const join = async () => {
    if (!d) return;
    setBusy(true);
    try { const r = await api<{ status: string }>(`/communities/${d.community.id}/join`, { body: {} }); if (r.status === "pending") toast(t("communities.pending")); s.reload(); }
    catch (x) { toast(errorText(x, t)); } finally { setBusy(false); }
  };
  const leave = async () => {
    if (!d || !(await confirmAction(t("communities.leave"), d.community.name, t("communities.leave"), t("common.cancel")))) return;
    try { await api(`/communities/${d.community.id}/leave`, { body: {} }); s.reload(); } catch (x) { toast(errorText(x, t)); }
  };
  const invite = async () => {
    if (!d) return;
    try {
      const r = await api<{ invite: { code: string } }>(`/communities/${d.community.id}/invites`, { body: {} });
      const url = `${WEB_URL}/invite/${r.invite.code}`;
      await Share.share({ message: `${d.community.name}\n${url}`, url });
    } catch (x) { toast(errorText(x, t)); }
  };
  if (s.error) return <Screen><Header title={t("communities.title")} onBack={() => router.back()} /><ErrorState error={s.error} onRetry={s.reload} /></Screen>;
  if (!d) return <Screen><Header title={t("communities.title")} onBack={() => router.back()} /><Loading /></Screen>;
  const c = d.community;
  const channels = d.channels ?? [];
  // تجميع القنوات حسب الفئة كما تظهر في الويب
  const groups = channels.reduce<{ category: string | null; items: Channel[] }[]>((acc, ch) => {
    const g = acc.find((x) => x.category === ch.category);
    if (g) g.items.push(ch); else acc.push({ category: ch.category, items: [ch] });
    return acc;
  }, []);
  return (
    <Screen>
      <Header title={c.name} sub={`${fmtNum(c.memberCount, locale)} ${t("communities.members")}`} onBack={() => router.back()}
        right={isMember ? <IconButton name="share" label={t("communities.invite")} onPress={invite} /> : undefined} />
      <ScrollView contentContainerStyle={{ padding: S(2), paddingTop: S(0.5), gap: S(1.5), paddingBottom: S(6), flexGrow: 1 }}>
        <Row gap={1.5}>
          <Avatar uri={c.iconUrl} name={c.name} size={64} />
          <View style={{ flex: 1, gap: S(0.75) }}>
            {!!c.description && <Txt variant="muted" numberOfLines={3}>{c.description}</Txt>}
            <Row gap={1} style={{ flexWrap: "wrap" }}>
              {isMember && !d.membership?.isOwner && <Button small kind="secondary" title={t("communities.leave")} onPress={leave} />}
              {!isMember && (d.membership?.status === "pending"
                ? <Txt variant="label" style={{ color: C.gold }}>{t("communities.pending")}</Txt>
                : <Button small title={t("communities.join")} loading={busy} disabled={d.membership?.status === "banned"} onPress={join} />)}
            </Row>
          </View>
        </Row>
        {!isMember ? <Empty icon="lock" title={c.isPrivate ? t("communities.privateNotice") : t("communities.joinToSee")} /> : channels.length === 0 ? <Empty icon="hash" title={t("common.empty")} /> : groups.map((g) => (
          <View key={g.category ?? "-"} style={{ gap: S(0.5) }}>
            <Txt variant="faint" accessibilityRole="header" style={{ textTransform: "uppercase" }}>{g.category ?? t("communities.channels")}</Txt>
            {g.items.map((ch) => (
              <Pressable key={ch.id} onPress={() => router.push(`/c/${encodeURIComponent(id)}/${ch.id}`)} accessibilityRole="button" accessibilityLabel={ch.name}
                style={({ pressed }) => ({ flexDirection: "row", alignItems: "center", gap: S(1.25), minHeight: 52, paddingHorizontal: S(1.5), borderRadius: R.md, backgroundColor: pressed ? C.surface2 : C.surface, borderWidth: 1, borderColor: C.border })}>
                <Icon name={channelIcon(ch.type)} size={20} color={C.violet} />
                <View style={{ flex: 1 }}>
                  <Txt variant="bold" numberOfLines={1}>{ch.name}</Txt>
                  {!!ch.topic && <Txt variant="faint" numberOfLines={1}>{ch.topic}</Txt>}
                </View>
                {ch.voice.length > 0 && <View style={{ backgroundColor: C.success, borderRadius: R.pill, paddingHorizontal: 8, paddingVertical: 2 }}><Txt variant="label" style={{ color: "#fff" }}>{ch.voice.length}</Txt></View>}
                <Icon name="chevron" size={16} color={C.faint} flip={rtl} />
              </Pressable>
            ))}
          </View>
        ))}
      </ScrollView>
    </Screen>
  );
}
