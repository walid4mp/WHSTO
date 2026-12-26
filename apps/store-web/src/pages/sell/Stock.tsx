import { useState } from "react";
import { endpoints as E } from "@whsto/store-api";
import { dateTime } from "@whsto/store-shared";
import { store } from "../../lib/api";
import { useT } from "../../lib/i18n";
import { useAction, usePages } from "../../lib/util";
import { Dialog, ErrorNote, Input, Load, More, onSubmit, Select, Submit, useToast } from "../../ui";

const REASONS = ["restock", "correction", "damage", "return"] as const;
export function StockDialog({ storeId, variantId, onHand, canEdit, close, done }: { storeId: string; variantId: string; onHand: number; canEdit: boolean; close(): void; done(n: number): void }) {
  const { t, lang } = useT(), toast = useToast(), params = { storeId, variantId }, [delta, setDelta] = useState(""), [reason, setReason] = useState<(typeof REASONS)[number]>("restock"), [note, setNote] = useState("");
  const log = usePages(variantId, (cursor) => store.call(E.stockMovements, { params, query: { cursor, limit: 10 } }));
  const go = useAction(async () => {
    const r = await store.call(E.adjustStock, { params, body: { delta: Number(delta), reason, note: note.trim() || undefined } });
    done(r.stock); setDelta(""); setNote(""); toast(t("stock.adjusted", { n: r.stock })); await log.reload();
  });
  return <Dialog title={t("prod.on_hand", { n: onHand })} onClose={close}>
    {canEdit && <form className="form" onSubmit={onSubmit(go.run)}><div className="two"><Input label={t("stock.delta")} hint={t("stock.delta_hint")} dir="ltr" pattern="[+\-]?0*[1-9][0-9]{0,5}" value={delta} onText={setDelta} />
      <Select label={t("stock.reason")} value={reason} onText={(v) => setReason(v as typeof reason)}>{REASONS.map((r) => <option key={r} value={r}>{t(`stock.r.${r}`)}</option>)}</Select></div>
      <Input label={t("stock.note")} optional maxLength={300} value={note} onText={setNote} /><ErrorNote error={go.error} /><Submit busy={go.busy}>{t("stock.adjust")}</Submit></form>}
    <h3>{t("stock.history")}</h3><Load of={log}>{(d) => <ul className="lines">{d.items.map((m) => <li key={m.id}><div><b><bdi dir="ltr">{m.delta > 0 ? "+" : ""}{m.delta}</bdi></b> {t(`stock.r.${m.reason}`)}{m.note && <p>{m.note}</p>}<p className="dim">{dateTime(m.createdAt, lang)}</p></div></li>)}</ul>}</Load><More of={log} />
  </Dialog>;
}
