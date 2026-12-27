import { useState } from "react";
import { endpoints as E } from "@whsto/store-api";
import { rough } from "@whsto/store-shared";
import { PlaceSheet } from "../components/places";
import { StoreLine } from "../components/shop";
import { Card, Chip, Empty, Load, More, Row, Screen } from "../components/ui";
import { store } from "../lib/api";
import { usePages } from "../lib/hooks";
import { useT } from "../lib/i18n";
import { usePlace } from "../lib/place";

export default function Stores() {
  const { t } = useT(), { place } = usePlace(), [on, setOn] = useState(false), [asking, setAsking] = useState(false), near = on ? place : null, at = near ? rough(near) : {};
  const l = usePages(JSON.stringify(["stores", at]), (cursor) => store.call(E.marketplaceStores, { query: { ...at, cursor, limit: 24 } }));
  return <Screen page title={t("market.street")} of={l}><Row><Chip title={t("sort.new")} on={!near} onPress={() => setOn(false)} /><Chip title={t("sort.near")} on={!!near} onPress={() => (place ? setOn(true) : setAsking(true))} /></Row>
    <Load of={l}>{(d) => d.items.length ? <Card style={{ paddingVertical: 2, gap: 0 }}>{d.items.map((s) => <StoreLine key={s.id} s={s} from={place} />)}</Card> : <Empty text={t(near ? "market.no_near" : "market.no_stores")} />}</Load><More of={l} />{asking && <PlaceSheet close={() => setAsking(false)} done={() => setOn(true)} />}</Screen>;
}
