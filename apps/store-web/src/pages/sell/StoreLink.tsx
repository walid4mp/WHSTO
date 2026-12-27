import { useMemo, useState } from "react";
import type { MerchantStore } from "@whsto/store-api";
import { qrPath } from "@whsto/store-shared/qr";
import { useT } from "../../lib/i18n";
import { useShare } from "../../share";
import { Dialog, Icon } from "../../ui";

/** رابط المتجر الذي يعطيه البائع لزبائنه */
export function StoreLink({ s, live }: { s: MerchantStore; live: boolean }) {
  const { t } = useT(), share = useShare(), [qr, setQr] = useState(false), path = `/s/${s.slug}`, url = location.origin + path;
  return <section className="mylink" aria-label={t("mylink.title")}><div><b>{t("mylink.title")}</b><bdi dir="ltr">{url.replace(/^https?:\/\//, "")}</bdi><small>{t(live ? "mylink.lead" : "mylink.off")}</small></div>
    <div className="acts"><button className="btn main" onClick={() => void share.copy(url)}><Icon name="copy" />{t("mylink.copy")}</button>
      {"share" in navigator && <button className="btn" onClick={() => void share(s.name, path)}><Icon name="share" />{t("c.share")}</button>}
      <a className="btn" href={`https://wa.me/?text=${encodeURIComponent(`${s.name}\n${url}`)}`} target="_blank" rel="noopener noreferrer"><Icon name="chat" />{t("mylink.whatsapp")}</a>
      <button className="btn" onClick={() => setQr(true)}><Icon name="qr" />{t("mylink.qr")}</button></div>
    {qr && <Qr s={s} url={url} close={() => setQr(false)} />}</section>;
}
function Qr({ s, url, close }: { s: MerchantStore; url: string; close(): void }) {
  const { t } = useT(), q = useMemo(() => qrPath(url), [url]);
  const save = () => {
    const c = document.createElement("canvas"), k = Math.ceil(1000 / q.size), x = c.getContext("2d")!; c.width = c.height = q.size * k;
    x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height); x.scale(k, k); x.fillStyle = "#000"; x.fill(new Path2D(q.d));
    const a = document.createElement("a"); a.href = c.toDataURL("image/png"); a.download = `${s.slug}-qr.png`; a.click();
  };
  return <Dialog title={s.name} onClose={close}><div className="qr"><svg viewBox={`0 0 ${q.size} ${q.size}`} role="img" aria-label={t("mylink.qr")} shapeRendering="crispEdges"><rect width={q.size} height={q.size} fill="#fff" /><path d={q.d} fill="#000" /></svg><bdi dir="ltr">{url.replace(/^https?:\/\//, "")}</bdi><p>{t("mylink.qr_lead")}</p><button className="btn main" onClick={save}>{t("mylink.qr_save")}</button></div></Dialog>;
}
