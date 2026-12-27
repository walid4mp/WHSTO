import { useState } from "react";
import { useI18n } from "../lib/i18n";
import Composer from "../components/Composer";
import Stories from "../components/Stories";
import Feed from "../components/Feed";
import { Tabs } from "../components/ui";
import type { Post } from "../components/Post";

export default function Home() {
  const { t } = useI18n();
  const [tab, setTab] = useState<"discover" | "following" | "trending">("discover");
  const [mine, setMine] = useState<Post[]>([]);
  return (
    <main className="page">
      <Stories />
      <Composer onPosted={(p) => setMine((m) => [p, ...m])} />
      <Tabs value={tab} onChange={setTab} items={[["discover", t("feed.forYou")], ["following", t("feed.following")], ["trending", t("feed.trending")]]} />
      <Feed tab="/home" path={`/feed/${tab}`} prepend={tab === "trending" ? [] : mine} emptyTitle={tab === "following" ? t("feed.emptyFollowing") : t("feed.emptyDiscover")} />
    </main>
  );
}
