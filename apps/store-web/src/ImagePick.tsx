import { useId, useState } from "react";
import { uploadImage, type Image } from "./lib/api";
import { useT } from "./lib/i18n";
import { ErrorNote, Icon } from "./ui";

/** زر رفع. الصور تُرفع بالترتيب ويُحتفظ بما نجح منها */
export function ImagePick({ onAdd, multiple, disabled, onBusy }: { onAdd(i: Image): void; multiple?: boolean; disabled?: boolean; onBusy?(b: boolean): void }) {
  const { t } = useT(), id = useId(), [busy, setBusy] = useState(false), [error, setError] = useState<unknown>();
  const run = async (files: File[]) => {
    setBusy(true); onBusy?.(true); setError(undefined);
    for (const f of files) try { onAdd(await uploadImage(f)); } catch (e) { setError(e); }
    setBusy(false); onBusy?.(false);
  };
  return <span className="pick"><input id={id} className="sr" type="file" accept="image/*" multiple={multiple} disabled={busy || disabled} onChange={(e) => { const f = [...(e.target.files ?? [])]; e.target.value = ""; if (f.length) void run(f); }} />
    <label htmlFor={id} className="btn" aria-disabled={busy || disabled}><Icon name="image" />{t(busy ? "sell.uploading" : "sell.upload")}</label><ErrorNote error={error} /></span>;
}
