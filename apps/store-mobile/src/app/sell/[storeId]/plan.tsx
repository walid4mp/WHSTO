import { useLocalSearchParams } from "expo-router";
import { endpoints as E } from "@whsto/store-api";
import { Plan } from "../../../components/plan";
import { Gate } from "../../../components/shop";
import { Load, Screen } from "../../../components/ui";
import { store } from "../../../lib/api";
import { useAuth } from "../../../lib/auth";
import { useLoad } from "../../../lib/hooks";
import { useT } from "../../../lib/i18n";

/** وجهة إشعارات الاشتراك */
export default function PlanScreen() { const { t } = useT(), { me } = useAuth(); return me ? <Inner key={me.id} /> : <Screen title={t("sell.tab.plan")}><Gate>{null}</Gate></Screen>; }
function Inner() {
  const { storeId } = useLocalSearchParams<{ storeId: string }>(), { t } = useT(), l = useLoad(storeId, () => store.call(E.merchantStore, { params: { storeId } }));
  return <Screen title={t("sell.tab.plan")}><Load of={l}>{(d) => <Plan s={d.store} locked={d.store.moderation === "suspended" || d.store.status === "closed"} />}</Load></Screen>;
}
