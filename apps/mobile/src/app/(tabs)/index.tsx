import { useEffect, useState } from "react";
import { View } from "react-native";
import { router } from "expo-router";
import { Image } from "expo-image";
import { TrialPrompt } from "../../components/Plans";
import { Feed } from "../../components/Feed";
import { StoriesRow } from "../../components/Stories";
import { IconButton, Row, Screen, Tabs, Txt } from "../../components/ui";
import { useI18n } from "../../lib/i18n";
import { api } from "../../lib/api";
import { getSocket } from "../../lib/realtime";
import { C, FONT, S } from "../../lib/theme";

type Tab = "following" | "discover" | "trending";
export default function Home() {
  const { t } = useI18n();
  const [tab, setTab] = useState<Tab>("following");
  const [unread, setUnread] = useState(0);
  useEffect(() => {
    const refresh = () => api<{ count: number }>("/notifications/unread-count").then((r) => setUnread(r.count)).catch(() => {});
    refresh();
    const s = getSocket();
    s?.on("notification", refresh);
    return () => { s?.off("notification", refresh); };
  }, []);
  const header = (
    <View style={{ marginHorizontal: -S(2), marginTop: -S(2), marginBottom: S(0.5) }}>
      <StoriesRow />
      <View style={{ paddingTop: S(1) }}>
        <Tabs value={tab} onChange={setTab} items={[{ key: "following", label: t("feed.following") }, { key: "discover", label: t("feed.forYou") }, { key: "trending", label: t("feed.trending") }]} />
      </View>
    </View>
  );
  return (
    <Screen>
      <Row style={{ paddingHorizontal: S(2), height: 58, justifyContent: "space-between" }}>
        <Row gap={1}>
          <Image source={require("../../../assets/logo.png")} style={{ width: 38, height: 38, borderRadius: 10 }} accessibilityLabel="WHSTO" />
          <Txt style={{ fontFamily: FONT.bold, fontSize: 22, letterSpacing: 1, color: C.text }}>WHSTO</Txt>
        </Row>
        <Row gap={0.5}>
          <IconButton name="search" filled label={t("common.search")} onPress={() => router.push("/search")} />
          <IconButton name="bell" filled label={t("nav.notifications")} badge={unread} onPress={() => router.push("/notifications")} />
          <IconButton name="spark" filled label={t("nav.explore")} onPress={() => router.push("/hub")} />
          <IconButton name="wallet" filled label={t("nav.wallet")} onPress={() => router.push("/wallet")} />
        </Row>
      </Row>
      <Feed key={tab} tab="index" path={`/feed/${tab}`} header={header} emptyTitle={tab === "following" ? t("feed.emptyFollowing") : t("feed.emptyDiscover")} />
      <TrialPrompt />
    </Screen>
  );
}
