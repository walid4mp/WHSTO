import { useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { endpoints as E, REPORT_REASONS } from "@whsto/store-api";
import { store } from "./lib/api";
import { useAuth } from "./lib/auth";
import { useT } from "./lib/i18n";
import { useAction } from "./lib/util";
import { Area, Dialog, ErrorNote, onSubmit, Select, Submit, useToast } from "./ui";

type What = { storeId: string; productId?: string; orderId?: string };
/** بلاغ إلى إدارة WHSTO. لا يُرسل إلى البائع */
export function Report({ label, ...what }: What & { label: string }) {
  const { me } = useAuth(), nav = useNavigate(), l = useLocation(), [open, setOpen] = useState(false);
  return <><button className="link" onClick={() => (me ? setOpen(true) : nav(`/login?next=${encodeURIComponent(l.pathname)}`))}>{label}</button>{open && <Form label={label} what={what} close={() => setOpen(false)} />}</>;
}
function Form({ label, what, close }: { label: string; what: What; close(): void }) {
  const { t } = useT(), toast = useToast(), [reason, setReason] = useState<(typeof REPORT_REASONS)[number] | "">(what.orderId ? "order_problem" : ""), [details, setDetails] = useState("");
  const go = useAction(async () => { await store.call(E.report, { body: { ...what, reason: reason || "other", details } }); toast(t("report.sent")); close(); });
  return <Dialog title={label} onClose={close}><form className="form" onSubmit={onSubmit(go.run)}>
    <p>{t("report.lead")}</p>
    <Select label={t("report.reason")} value={reason} onText={(v) => setReason(v as typeof reason)}><option value="">{t("c.choose")}</option>{REPORT_REASONS.map((r) => <option key={r} value={r}>{t(`report.r.${r}`)}</option>)}</Select>
    <Area label={t("report.details")} required minLength={10} maxLength={1000} value={details} onText={setDetails} />
    <ErrorNote error={go.error} /><Submit busy={go.busy}>{t("report.send")}</Submit></form></Dialog>;
}
