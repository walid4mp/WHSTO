import { useState } from "react";
import { can, endpoints as E, type Result } from "@whsto/store-api";
import { store } from "../../lib/api";
import { useT } from "../../lib/i18n";
import { useAction, useLoad } from "../../lib/util";
import { ErrorNote, Input, Load, onSubmit, Select, Submit, useToast } from "../../ui";
import type { Panel } from "./Manage";

type Role = "manager" | "catalog" | "orders" | "analyst";
export default function Team({ s, locked }: Panel) {
  const { t } = useT(), toast = useToast(), params = { storeId: s.id }, l = useLoad(`team${s.id}`, () => store.call(E.members, { params })), roles: Role[] = s.role === "owner" ? ["manager", "catalog", "orders", "analyst"] : ["catalog", "orders", "analyst"];
  const [username, setU] = useState(""), [role, setRole] = useState<Role>("catalog"), manage = !locked && can(s.role, "members.manage");
  const go = useAction(async () => { await store.call(E.inviteMember, { params, body: { username: username.trim().replace(/^@/, ""), role } }); setU(""); toast(t("team.sent")); await l.reload(); });
  return <div className="form">
    {manage && <form className="form" onSubmit={onSubmit(go.run)}><h2>{t("team.invite")}</h2><div className="two"><Input label={t("team.username")} dir="ltr" autoCapitalize="none" autoComplete="off" minLength={3} maxLength={33} value={username} onText={setU} /><Select label={t("team.role")} value={role} onText={(v) => setRole(v as Role)}>{roles.map((r) => <option key={r} value={r}>{t(`role.${r}`)}</option>)}</Select></div><ErrorNote error={go.error} /><Submit busy={go.busy}>{t("team.send")}</Submit></form>}
    <Load of={l}>{(d) => <ul className="lines">{d.items.map((m) => <Member key={m.userId} m={m} storeId={s.id} roles={manage && m.role !== "owner" && (s.role === "owner" || m.role !== "manager") ? roles : []} done={l.reload} />)}</ul>}</Load>
  </div>;
}
function Member({ m, storeId, roles, done }: { m: Result<typeof E.members>["items"][number]; storeId: string; roles: Role[]; done(): Promise<void> }) {
  const { t } = useT(), toast = useToast(), params = { storeId, userId: m.userId };
  const role = useAction(async (r: Role) => { await store.call(E.updateMember, { params, body: { role: r } }); toast(t("c.saved")); await done(); });
  const del = useAction(async () => { if (!confirm(t("team.remove_ask", { name: m.displayName }))) return; await store.call(E.removeMember, { params }); toast(t("team.removed")); await done(); });
  return <li><div><b>{m.displayName}</b> <span className="dim" dir="ltr">@{m.username}</span>{m.status === "invited" && <p className="dim">{t("team.pending")}</p>}<ErrorNote error={role.error ?? del.error} /></div>
    <div className="acts">{roles.length ? <><select aria-label={t("team.role")} value={m.role} disabled={role.busy} onChange={(e) => void role.run(e.target.value as Role)}>{roles.map((r) => <option key={r} value={r}>{t(`role.${r}`)}</option>)}</select><button className="btn risk" disabled={del.busy} onClick={() => void del.run()}>{t("c.remove")}</button></> : <span>{t(`role.${m.role}`)}</span>}</div></li>;
}
