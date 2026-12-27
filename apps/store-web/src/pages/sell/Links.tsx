import { useState } from "react";
import { can, CARRIER_IDS, endpoints as E, type Connection, type ProviderId } from "@whsto/store-api";
import { placeLabel, PROVIDER_NAMES } from "@whsto/store-shared";
import { store } from "../../lib/api";
import { useT } from "../../lib/i18n";
import { useDz } from "../../lib/place";
import { useAction, useLoad } from "../../lib/util";
import { Check, Dialog, ErrorNote, Input, Load, onSubmit, Select, Submit, useToast } from "../../ui";
import type { Panel } from "./Manage";

/** حسابات البائع نفسه لدى مزود الدفع وشركات التوصيل */
export default function Links({ s, locked }: Panel) {
  const { t } = useT(), params = { storeId: s.id }, l = useLoad(`ln${s.id}`, () => store.call(E.connections, { params })), [edit, setEdit] = useState<ProviderId>();
  const card = (p: ProviderId, c?: Connection) => { const mine = can(s.role, p === "chargily" ? "store.money" : "store.update"); return <li key={p}><div><b>{PROVIDER_NAMES[p]}</b>{c && <span className={`tag ${c.active && c.live ? "active" : ""}`}>{t(!c.active ? "link.paused" : c.live ? "link.on" : "link.test")}</span>}<p>{t(`link.${p}`)}</p>{c && <p className="dim">{t("link.key_ends", { hint: `\u2066${c.hint}\u2069` })}</p>}{!mine && <p className="dim">{t("link.owner_only")}</p>}</div>
    {!locked && mine && <div className="acts"><button className={`btn ${c ? "" : "main"}`} onClick={() => setEdit(p)}>{t(c ? "link.edit" : "link.connect")}</button></div>}</li>; };
  return <><p>{t("link.lead")}</p><Load of={l}>{(d) => { const of = (p: ProviderId) => d.items.find((c) => c.provider === p); return <>
    <h2>{t("link.pay")}</h2><ul className="lines">{card("chargily", of("chargily"))}</ul>
    <h2>{t("link.carriers")}</h2><p className="note">{t("link.beta")}</p><ul className="lines">{CARRIER_IDS.map((p) => card(p, of(p)))}</ul>
    {edit && <Form s={s} p={edit} c={of(edit)} close={() => setEdit(undefined)} done={l.reload} />}</>; }}</Load></>;
}
function Form({ s, p, c, close, done }: { s: Panel["s"]; p: ProviderId; c?: Connection; close(): void; done(): Promise<void> }) {
  const { t, lang } = useT(), dz = useDz(), toast = useToast(), carrier = p !== "chargily", params = { storeId: s.id, provider: p }, [f, set] = useState({ key: "", id: "", active: c?.active ?? true, wilaya: c?.wilaya ? String(c.wilaya) : "" }), up = (x: Partial<typeof f>) => set((o) => ({ ...o, ...x }));
  const go = useAction(async () => { const key = f.key.trim(); await store.call(E.saveConnection, { params, body: { key: key || undefined, id: key && carrier ? f.id.trim() : undefined, active: f.active, wilaya: carrier && f.wilaya ? Number(f.wilaya) : null } }); toast(t(key ? "link.saved" : "c.saved")); await done(); close(); });
  const del = useAction(async () => { if (!confirm(t("link.remove_ask", { name: PROVIDER_NAMES[p] }))) return; await store.call(E.deleteConnection, { params }); toast(t("link.removed")); await done(); close(); });
  return <Dialog title={PROVIDER_NAMES[p]} onClose={close}><form className="form" autoComplete="off" onSubmit={onSubmit(go.run)}><p>{t(`link.where.${p}`)}</p>
    {p !== "chargily" && <Input label={t(`link.id.${p}`)} optional={!!c && !f.key} dir="ltr" maxLength={300} autoComplete="off" value={f.id} onText={(id) => up({ id })} />}
    <Input label={t(`link.k.${p}`)} hint={t(c ? "link.key_keep" : "link.key_hint")} optional={!!c} type="password" dir="ltr" minLength={8} maxLength={300} autoComplete="new-password" value={f.key} onText={(key) => up({ key })} />
    {carrier && <Select label={t("link.wilaya")} value={f.wilaya} onText={(wilaya) => up({ wilaya })}><option value="">{""}</option>{dz?.wilayas().map((w) => <option key={w.code} value={w.code}>{`${w.code} ${placeLabel(w, lang)}`}</option>)}</Select>}
    <Check label={t(carrier ? "link.active.carrier" : "link.active.chargily")} checked={f.active} onChange={(active) => up({ active })} />
    <ErrorNote error={go.error ?? del.error} /><Submit busy={go.busy}>{t(c ? "c.save" : "link.connect")}</Submit>{c && <button type="button" className="btn risk" disabled={del.busy} onClick={() => void del.run()}>{t("c.remove")}</button>}</form></Dialog>;
}
