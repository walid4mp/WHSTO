import { useCallback, useEffect, useRef, useState } from "react";
import { FlatList, Pressable, RefreshControl, View } from "react-native";
import { Image } from "expo-image";
import { router } from "expo-router";
import { api } from "../lib/api";
import { useI18n } from "../lib/i18n";
import { getSocket } from "../lib/realtime";
import { useAsync } from "../lib/useAsync";
import { errorText } from "../lib/errors";
import { timeAgo } from "@whsto/i18n";
import { Avatar, Button, Empty, ErrorState, Header, ListSkeleton, Row, Screen, Tabs, Txt, useToast } from "../components/ui";
import { Appear, Pressy } from "../components/motion";
import { Icon } from "../components/Icon";
import { PeopleYouMayKnow } from "../components/Identity";
import { C, S } from "../lib/theme";
import { notificationHref } from "../lib/links";

type Actor = { id: string; username: string; displayName: string; avatarUrl: string | null };
type N = { id: string; type: string; actor: Actor | null; entityType: string | null; entityId: string | null; data?: Record<string, unknown>; readAt: string | null; createdAt: string;
  target?: { text?: string | null; thumb?: string | null; gone?: boolean } | null };
type Tab = "all" | "follows" | "interactions" | "messages" | "suggestions";
type Summary = { total: number; tabs: Record<Exclude<Tab, "all">, number> };
const TABS: Tab[] = ["all", "follows", "interactions", "messages", "suggestions"];

export default function Notifications() {
  const { t } = useI18n();
  const toast = useToast();
  const [tab, setTab] = useState<Tab>("all");
  const s = useAsync(() => api<{ items: N[] }>("/notifications", { query: { tab: tab === "all" ? undefined : tab } }), [tab]);
  const [items, setItems] = useState<N[]>([]);
  const [sum, setSum] = useState<Summary | null>(null);
  const [handled, setHandled] = useState<Record<string, "accepted" | "declined">>({});
  useEffect(() => { if (s.data) setItems(s.data.items); }, [s.data]);
  const loadSum = useCallback(() => { api<Summary>("/notifications/summary").then(setSum).catch(() => {}); }, []);
  useEffect(loadSum, [loadSum]);
  // عدة إشعارات تصل معاً = تحديث واحد
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    const so = getSocket();
    const onNew = () => { if (timer.current) clearTimeout(timer.current); timer.current = setTimeout(() => { s.reload(); loadSum(); }, 400); };
    const onRead = (p: { ids: string[] | null }) => {
      const now = new Date().toISOString();
      setItems((xs) => xs.map((n) => (!n.readAt && (!p.ids || p.ids.includes(n.id)) ? { ...n, readAt: now } : n)));
      loadSum();
    };
    so?.on("notification", onNew); so?.on("notification:read", onRead);
    return () => { so?.off("notification", onNew); so?.off("notification:read", onRead); if (timer.current) clearTimeout(timer.current); };
  }, [s.reload, loadSum]); // eslint-disable-line react-hooks/exhaustive-deps

  const markRead = (ids?: string[]) => {
    const now = new Date().toISOString();
    setItems((xs) => xs.map((n) => (!n.readAt && (!ids || ids.includes(n.id)) ? { ...n, readAt: now } : n)));
    api("/notifications/read", { body: ids ? { ids } : {} }).then(loadSum).catch(() => {});
  };
  const open = (n: N) => { if (!n.readAt) markRead([n.id]); const to = notificationHref(n); if (to) router.push(to); };
  const openProfile = (n: N) => { if (!n.actor) return; if (!n.readAt) markRead([n.id]); router.push(`/u/${n.actor.username}`); };
  const answer = async (n: N, action: "accept" | "decline") => {
    if (!n.actor) return;
    try { await api(`/me/follow-requests/${n.actor.id}/${action}`, { method: "POST" }); setHandled((h) => ({ ...h, [n.id]: action === "accept" ? "accepted" : "declined" })); if (!n.readAt) markRead([n.id]); }
    catch (x) { toast(errorText(x, t)); }
  };
  const label = (n: N) => {
    if (n.type === "follow" && n.data?.accepted) return t("notifications.followAccepted");
    if (n.type === "plan_sub" && n.data?.action) { const k = `subs.notif.${n.data.action}`; const v = t(k); if (v !== k) return v; }
    if (n.type === "wallet_dispute" && n.data?.status) return `${t("notifications.types.wallet_dispute")}: ${t(`ledger.dstatus.${n.data.status}`)}`;
    const k = `notifications.types.${n.type}`; const v = t(k); return v === k ? t("notifications.types.other") : v;
  };
  const preview = (n: N): string | null => {
    const p = n.data?.preview;
    if (n.type === "message") return p === "locked" ? t("notifications.msgLocked") : p === "ephemeral" ? t("notifications.msgEphemeral") : n.data?.textPreview ? String(p) : p ? t("notifications.msgMedia") : null;
    if (typeof p === "string" && p) return p;
    if (n.target?.gone) return t("notifications.gone");
    return n.target?.text ?? null;
  };
  const count = (k: Tab) => (sum ? (k === "all" ? sum.total : sum.tabs[k]) : 0);
  const tabLabel = (k: Tab) => { const c = count(k); return c > 0 ? `${t(`notifications.tabs.${k}`)} · ${c > 99 ? "99+" : c}` : t(`notifications.tabs.${k}`); };
  return (
    <Screen>
      <Header title={t("notifications.title")} onBack={() => router.back()} right={<Button small kind="plain" title={t("notifications.markAll")} onPress={() => markRead()} disabled={!sum?.total} />} />
      <Tabs scroll value={tab} onChange={setTab} items={TABS.map((k) => ({ key: k, label: tabLabel(k) }))} />
      {s.loading && !s.data ? <ListSkeleton avatar={44} /> : s.error && !s.data ? <ErrorState error={s.error} onRetry={s.reload} /> : (
        <FlatList
          data={items}
          keyExtractor={(n) => n.id}
          contentContainerStyle={{ padding: S(2), gap: S(1), flexGrow: 1 }}
          refreshControl={<RefreshControl refreshing={s.loading} onRefresh={() => { s.reload(); loadSum(); }} tintColor={C.purple} />}
          ListHeaderComponent={tab === "suggestions" ? <View style={{ marginBottom: S(1) }}><PeopleYouMayKnow limit={9} /></View> : undefined}
          ListEmptyComponent={tab === "suggestions" ? undefined : <Empty icon="bell" title={t("notifications.empty")} />}
          renderItem={({ item: n, index }) => {
            const to = notificationHref(n); const pv = preview(n); const h = handled[n.id];
            return (
              <Appear index={index}>
                <Pressy testID="notif-row" onPress={() => open(n)} accessibilityRole={to ? "link" : "button"} scaleTo={0.98}
                  style={{ flexDirection: "row", alignItems: "flex-start", gap: S(1.5), padding: S(1.5), borderRadius: 12, backgroundColor: n.readAt ? C.surface : C.purple + "1A" }}>
                  {n.actor
                    ? <Pressable testID="notif-avatar" onPress={() => openProfile(n)} accessibilityRole="link" accessibilityLabel={t("notifications.openProfile", { name: n.actor.displayName })} hitSlop={4}>
                        <Avatar uri={n.actor.avatarUrl} name={n.actor.displayName} size={44} />
                      </Pressable>
                    : <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: C.surface2, alignItems: "center", justifyContent: "center" }}><Icon name="bell" color={C.muted} /></View>}
                  <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                    <Txt>{n.actor ? <Txt variant="bold">{n.actor.displayName} </Txt> : null}<Txt variant="muted">{label(n)}</Txt></Txt>
                    {pv && <Txt testID="notif-preview" variant="small" numberOfLines={2} style={{ opacity: n.target?.gone ? 0.6 : 1 }}>{pv}</Txt>}
                    <Txt variant="faint">{timeAgo(n.createdAt, t)}</Txt>
                    {n.type === "follow_request" && n.actor && (
                      h ? <Txt variant="faint">{t(`notifications.${h}`)}</Txt> : (
                        <Row gap={1} style={{ marginTop: S(0.5) }}>
                          <Button small title={t("notifications.accept")} onPress={() => void answer(n, "accept")} />
                          <Button small kind="ghost" title={t("notifications.decline")} onPress={() => void answer(n, "decline")} />
                        </Row>
                      )
                    )}
                  </View>
                  {!!n.target?.thumb && <Image source={{ uri: n.target.thumb }} style={{ width: 48, height: 48, borderRadius: 8 }} contentFit="cover" />}
                  {!n.readAt && <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: C.purple, marginTop: 6 }} />}
                </Pressy>
              </Appear>
            );
          }}
        />
      )}
    </Screen>
  );
}
