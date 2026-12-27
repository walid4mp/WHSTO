import { router, type Href } from "expo-router";
import { useEffect } from "react";
import { Pressable, View } from "react-native";
import { endpoints as E, type Result } from "@whsto/store-api";
import { dateTime, noticeLink, noticeText } from "@whsto/store-shared";
import { PushCard } from "../components/push";
import { Gate } from "../components/shop";
import { Btn, Empty, ErrorNote, H, Line, Load, More, Row, Screen, Txt, useToast } from "../components/ui";
import { store } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useAction, useLoad, usePages } from "../lib/hooks";
import { useT } from "../lib/i18n";
import { useC } from "../lib/theme";

export default function Notifications() { const { t } = useT(), { me } = useAuth(); return me ? <Inner key={me.id} /> : <Screen title={t("nav.notifications")}><Gate>{null}</Gate></Screen>; }
function Inner() {
  const { t, lang } = useT(), c = useC(), inv = useLoad("inv", () => store.call(E.invites, {})), l = usePages("n", (cursor) => store.call(E.notifications, { query: { cursor } })), unread = l.data?.unread;
  useEffect(() => { if (unread) store.call(E.readNotifications, { body: {} }).catch(() => {}); }, [unread]);
  return <Screen title={t("nav.notifications")} of={{ reload: () => Promise.all([inv.reload(), l.reload()]) }}>{!!inv.data?.items.length && <View><H>{t("notif.invites")}</H>{inv.data.items.map((i) => <Invite key={i.storeId} i={i} done={inv.reload} />)}</View>}
    <PushCard ask /><Load of={l}>{(d) => d.items.length ? <View>{d.items.map((n) => { const to = noticeLink(n); return <Pressable key={n.id} disabled={!to} accessibilityRole={to ? "link" : undefined} onPress={() => router.push(to as Href)} style={{ borderBottomWidth: 1, borderColor: c.line, paddingVertical: 12, borderStartWidth: n.readAt ? 0 : 4, borderStartColor: c.gold, paddingStart: n.readAt ? 0 : 10 }}><Txt w={n.readAt ? 400 : 700} color={to ? c.main : undefined}>{noticeText(n, t)}</Txt><Txt size={14} dim>{dateTime(n.createdAt, lang)}</Txt></Pressable>; })}</View> : <Empty text={t("notif.empty")} />}</Load><More of={l} /></Screen>;
}
function Invite({ i, done }: { i: Result<typeof E.invites>["items"][number]; done(): Promise<void> }) {
  const { t } = useT(), toast = useToast(), params = { storeId: i.storeId }, yes = useAction(async () => { await store.call(E.acceptInvite, { params }); toast(t("notif.accepted")); router.replace(`/sell/${i.storeId}`); }), no = useAction(async () => { await store.call(E.leaveStore, { params }); await done(); });
  return <Line><Txt>{t("notif.invite", { store: i.storeName, role: t(`role.${i.role}`) })}</Txt><ErrorNote error={yes.error ?? no.error} /><Row><Btn kind="main" title={t("notif.accept")} busy={yes.busy} disabled={no.busy} onPress={() => void yes.run()} /><Btn title={t("notif.decline")} busy={no.busy} disabled={yes.busy} onPress={() => void no.run()} /></Row></Line>;
}
