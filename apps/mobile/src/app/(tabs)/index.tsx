import { useEffect, useState } from "react";
import { router } from "expo-router";
import { Image } from "expo-image";
import { Feed } from "../../components/Feed";
import { IconButton, Row, Screen, Tabs } from "../../components/ui";
import { useI18n } from "../../lib/i18n";
import { api } from "../../lib/api";
import { getSocket } from "../../lib/realtime";
import { S } from "../../lib/theme";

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
  return (
    <Screen>
      <Row style={{ paddingHorizontal: S(2), height: 56, justifyContent: "space-between" }}>
        <Image source={require("../../../assets/logo.png")} style={{ width: 36, height: 36, borderRadius: 8 }} accessibilityLabel="WHSTO" />
        <Row gap={0}>
          <IconButton name="search" label={t("common.search")} onPress={() => router.push("/search")} />
          <IconButton name="bell" label={t("nav.notifications")} badge={unread} onPress={() => router.push("/notifications")} />
          <IconButton name="wallet" label={t("nav.wallet")} onPress={() => router.push("/wallet")} />
        </Row>
      </Row>
      <Tabs value={tab} onChange={setTab} items={[{ key: "following", label: t("feed.following") }, { key: "discover", label: t("feed.forYou") }, { key: "trending", label: t("feed.trending") }]} />
      <Feed key={tab} path={`/feed/${tab}`} emptyTitle={tab === "following" ? t("feed.emptyFollowing") : t("feed.emptyDiscover")} />
    </Screen>
  );
}
