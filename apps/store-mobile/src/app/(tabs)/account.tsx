import { router } from "expo-router";
import { Text, View } from "react-native";
import { endpoints as E } from "@whsto/store-api";
import { LANGS, type Lang } from "@whsto/store-shared";
import { PushCard } from "../../components/push";
import { Badge, Gate, Unverified } from "../../components/shop";
import { Awning, Dusk } from "../../components/Shopfront";
import { Btn, Card, MenuRow, Screen, Select, Txt } from "../../components/ui";
import { store } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { useAction, useLoad } from "../../lib/hooks";
import { useT } from "../../lib/i18n";
import { FONT, NIGHT, PAD, useC } from "../../lib/theme";

export default function Account() {
  const { t, lang, setLang, rtl } = useT(), c = useC(), { me, waiting, signOut } = useAuth(), out = useAction(signOut), chats = useLoad(`chats${me?.id}`, async () => (me ? (await store.call(E.chatUnread, {})).count : 0), true), bell = useLoad(`bell${me?.id}`, async () => (me ? (await store.call(E.notifications, { query: { limit: 1 } })).unread : 0), true);
  return <Screen night page flush back={false} title="" top={<Txt size={20} w={700} color={NIGHT.ink} accessibilityRole="header" style={{ flex: 1 }}>{t("account.title")}</Txt>}>
    <View style={{ overflow: "hidden", padding: PAD, paddingBottom: 40 }}><Dusk id="me" />{me ? <View style={{ flexDirection: "row", alignItems: "center", gap: 14 }}><Badge name={me.displayName} accent="#f5b83d" size={60} /><View style={{ flex: 1 }}><Text numberOfLines={1} style={{ fontFamily: FONT.sign, fontSize: 28, lineHeight: 40, color: NIGHT.ink, textAlign: rtl ? "right" : "left" }}>{me.displayName}</Text><Txt color={NIGHT.dim}>{`\u2066@${me.username}\u2069`}</Txt></View></View>
      : waiting ? <Gate>{null}</Gate> : <View style={{ gap: 12 }}><Text style={{ fontFamily: FONT.sign, fontSize: 30, lineHeight: 42, color: NIGHT.ink, textAlign: rtl ? "right" : "left" }}>{t("guest.welcome")}</Text><Txt color={NIGHT.dim} size={15}>{t("guest.account_lead")}</Txt><View style={{ flexDirection: "row", gap: 10 }}><Btn kind="main" title={t("auth.login")} onPress={() => router.push("/login")} style={{ flex: 1, backgroundColor: NIGHT.lamp, borderColor: NIGHT.lamp }} color="#1b1033" /><Btn title={t("auth.register")} onPress={() => router.push("/register")} style={{ flex: 1, borderColor: "#ffffff66" }} color={NIGHT.ink} /></View></View>}</View>
    <View style={{ paddingHorizontal: PAD - 4, gap: 12, marginTop: -34 }}>
      {me && <><Unverified /><Card style={{ paddingVertical: 2, gap: 0 }}><MenuRow icon="box" title={t("order.mine")} onPress={() => router.navigate("/orders")} /><MenuRow icon="heart" title={t("fav.title")} onPress={() => router.push("/favorites")} /><MenuRow icon="chat" title={t("chat.title")} badge={chats.data} onPress={() => router.push("/chats")} /><MenuRow icon="bell" title={t("nav.notifications")} badge={bell.data} onPress={() => router.push("/notifications")} /><MenuRow icon="pin" title={t("account.addresses")} onPress={() => router.push("/addresses")} /><MenuRow last icon="globe" title={t("account.prefs")} onPress={() => router.push("/prefs")} /></Card></>}
      <View style={{ borderRadius: 12, overflow: "hidden", backgroundColor: c.card }}><Awning accent={c.main} h={26} /><View style={{ padding: 14, gap: 10 }}><Txt size={18} w={700}>{t("home.sell_title")}</Txt><Txt size={15} dim>{t("home.sell_lead")}</Txt><Btn icon="shop" title={t(me ? "home.sell_go" : "market.open_store")} onPress={() => router.push("/sell")} /></View></View>
      {me && <PushCard />}
      <Card><Select label={t("nav.language")} value={lang} onChange={(v) => setLang(v as Lang)} options={Object.entries(LANGS).map(([value, label]) => ({ value, label }))} /></Card>
      {me && <Btn kind="risk" title={t("nav.logout")} busy={out.busy} onPress={() => void out.run()} />}</View></Screen>;
}
