import { endpoints as E } from "@whsto/store-api";
import { dateTime } from "@whsto/store-shared";
import { store } from "../../lib/api";
import { hasKey, useT } from "../../lib/i18n";
import { useLoad, usePages } from "../../lib/util";
import { Load, More } from "../../ui";
import type { Panel } from "./Manage";

export default function Activity({ s, lang }: Panel) {
  const { t } = useT(), params = { storeId: s.id }, team = useLoad(`team${s.id}`, () => store.call(E.members, { params })), l = usePages(`act${s.id}`, (cursor) => store.call(E.activity, { params, query: { cursor } }));
  const who = (id: string | null, action: string) => (action.startsWith("platform.") ? t("act.platform") : team.data?.items.find((m) => m.userId === id)?.displayName ?? (team.data ? t("act.former") : ""));
  return <><Load of={l}>{(d) => <ul className="lines">{d.items.map((a) => { const k = `act.${a.action}`; return <li key={a.id}><div><b>{who(a.actorId, a.action)}</b><p>{hasKey(k) ? t(k) : a.action}{typeof a.meta.reason === "string" && `: ${a.meta.reason}`}</p></div><span className="dim">{dateTime(a.createdAt, lang)}</span></li>; })}</ul>}</Load><More of={l} /></>;
}
