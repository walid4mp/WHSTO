import { router } from "expo-router";
import { View } from "react-native";
import { endpoints as E } from "@whsto/store-api";
import { Feed } from "../components/feed";
import { Gate } from "../components/shop";
import { Empty, Screen } from "../components/ui";
import { store } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useFavorites } from "../lib/favorites";
import { usePages } from "../lib/hooks";
import { useT } from "../lib/i18n";

export default function Favorites() { const { t } = useT(), { me } = useAuth(); return me ? <Inner key={me.id} /> : <Screen title={t("fav.title")}><Gate>{null}</Gate></Screen>; }
function Inner() {
  const { t } = useT(), { has } = useFavorites(), l = usePages("fav", async () => ({ ...(await store.call(E.favorites, {})), nextCursor: null as string | null }), true);
  return <Screen raw page title={t("fav.title")}><Feed showStore header={<View style={{ height: 12 }} />} of={{ ...l, data: l.data && { ...l.data, items: l.data.items.filter((p) => has(p.id)) } }} empty={<Empty text={t("fav.empty")} action={t("c.go_market")} onAction={() => router.dismissTo("/")} />} /></Screen>;
}
