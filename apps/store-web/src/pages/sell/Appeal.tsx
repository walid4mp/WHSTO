import { useState } from "react";
import { endpoints as E } from "@whsto/store-api";
import { store } from "../../lib/api";
import { useT } from "../../lib/i18n";
import { useAction } from "../../lib/util";
import { Area, Dialog, ErrorNote, onSubmit, Submit, useToast } from "../../ui";

/** اعتراض على قرار الإدارة بحق المتجر أو منتج */
export function Appeal({ storeId, productId }: { storeId: string; productId?: string }) {
  const { t } = useT(), toast = useToast(), [open, setOpen] = useState(false), [details, setDetails] = useState("");
  const go = useAction(async () => { await store.call(E.appeal, { params: { storeId }, body: { productId, details } }); toast(t("appeal.sent")); setOpen(false); });
  return <> <button type="button" className="link" onClick={() => setOpen(true)}>{t("appeal.open")}</button>{open && <Dialog title={t("appeal.open")} onClose={() => setOpen(false)}><form className="form" onSubmit={onSubmit(go.run)}>
    <Area label={t("appeal.details")} hint={t("appeal.hint")} required minLength={10} maxLength={1000} value={details} onText={setDetails} /><ErrorNote error={go.error} /><Submit busy={go.busy}>{t("appeal.send")}</Submit></form></Dialog>}</>;
}
