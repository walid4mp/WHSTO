import { useEffect, useRef, useState } from "react";
import { endpoints as E } from "@whsto/store-api";
import { session, store, whsto } from "./lib/api";
import { useAuth } from "./lib/auth";
import { useT } from "./lib/i18n";
import { useAction } from "./lib/util";
import { Area, Dialog, ErrorNote, Icon, onSubmit, Submit } from "./ui";

const SOCIAL = "https://www.whsto.com/WHSTO.SOCIAL";

/** رمز الدخول القادم من WHSTO SOCIAL: يُقرأ مرة ويُمحى من شريط العنوان فوراً */
let code = /^#wh=([\w.-]+)$/.exec(location.hash)?.[1];
if (code) history.replaceState(history.state, "", location.pathname + location.search);

/** يعرض المتابعة بالحساب نفسه. لا يدخل دون تأكيد: قد يكون الرابط من شخص آخر */
export function Handoff() {
  const { t } = useT(), { me, loading, reload } = useAuth(), [name, setName] = useState<string>(), [off, setOff] = useState(false);
  const drop = () => { code = undefined; setOff(true); };
  useEffect(() => { if (code && !loading && !me) store.call(E.openHandoff, { body: { code } }).then((r) => setName(r.user.displayName), drop); }, [loading, me]);
  const go = useAction(async () => {
    const { session: s } = await store.call(E.openHandoff, { body: { code: code!, confirm: true } });
    session.set(s!.accessToken, s!.refreshToken); await reload(); drop();
  });
  if (off || me || !name) return null;
  return <div className="strip handoff" role="region" aria-label={t("auth.login")}><span>{t("handoff.ask", { name })}</span>
    {!go.error && <button className="btn main" disabled={go.busy} onClick={() => void go.run()}>{t("handoff.yes")}</button>}<button className="btn" onClick={drop}>{t("handoff.no")}</button><ErrorNote error={go.error} /></div>;
}

/** «انشر في WHSTO»: منشور عادي من حساب المستخدم، والرابط يظهر هناك بطاقة منتج بسعرها الحالي */
export function PostToWhsto({ id, title, className }: { id: string; title: string; className?: string }) {
  const { t } = useT(), [open, setOpen] = useState(false);
  return <><button type="button" className={className ?? "btn"} onClick={() => setOpen(true)}><Icon name="chat" />{t("wpost.button")}</button>{open && <Compose id={id} title={title} close={() => setOpen(false)} />}</>;
}
function Compose({ id, title, close }: { id: string; title: string; close(): void }) {
  const { t } = useT(), [text, setText] = useState(title), [post, setPost] = useState<string>(), key = useRef(crypto.randomUUID());
  const go = useAction(async () => { setPost((await whsto<{ post: { id: string } }>("/posts", { body: { type: "text", body: `${text.trim()}\n${location.origin}/p/${id}`.trim(), clientKey: key.current } })).post.id); });
  return <Dialog title={t("wpost.button")} onClose={close}>{post
    ? <div className="form" role="status"><p>{t("wpost.done")}</p><a className="btn main" href={`${SOCIAL}/post/${post}`} target="_blank" rel="noopener noreferrer">{t("wpost.see")}</a></div>
    : <form className="form" onSubmit={onSubmit(go.run)}><p>{t("wpost.lead")}</p><Area label={t("wpost.text")} optional dir="auto" maxLength={2000} value={text} onText={setText} /><ErrorNote error={go.error} /><Submit busy={go.busy}>{t("wpost.go")}</Submit></form>}</Dialog>;
}
