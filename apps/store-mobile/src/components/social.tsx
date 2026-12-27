import { randomUUID } from "expo-crypto";
import { useState } from "react";
import { Linking } from "react-native";
import { whsto } from "../lib/api";
import { SOCIAL_URL, WEB_URL } from "../lib/config";
import { useAction } from "../lib/hooks";
import { useT } from "../lib/i18n";
import { Btn, ErrorNote, Field, Sheet, Txt } from "./ui";

/** «انشر في WHSTO»: منشور عادي من حساب المستخدم، والرابط يظهر هناك بطاقة منتج بسعرها الحالي */
export function PostToWhsto({ id, title }: { id: string; title: string }) {
  const { t } = useT(), [open, setOpen] = useState(false);
  return <><Btn icon="chat" title={t("wpost.button")} onPress={() => setOpen(true)} />{open && <Compose id={id} title={title} close={() => setOpen(false)} />}</>;
}
function Compose({ id, title, close }: { id: string; title: string; close(): void }) {
  const { t } = useT(), [text, setText] = useState(title), [post, setPost] = useState<string>(), [key] = useState(() => randomUUID());
  const go = useAction(async () => { setPost((await whsto<{ post: { id: string } }>("/posts", { body: { type: "text", body: `${text.trim()}\n${WEB_URL}/p/${id}`.trim(), clientKey: key } })).post.id); });
  return <Sheet title={t("wpost.button")} close={close}>{post
    ? <><Txt accessibilityLiveRegion="polite">{t("wpost.done")}</Txt><Btn kind="main" title={t("wpost.see")} onPress={() => void Linking.openURL(`${SOCIAL_URL}/post/${post}`)} /></>
    : <><Txt dim>{t("wpost.lead")}</Txt><Field label={t("wpost.text")} optional multiline maxLength={2000} value={text} onChangeText={setText} /><ErrorNote error={go.error} /><Btn kind="main" title={t("wpost.go")} busy={go.busy} onPress={() => void go.run()} /></>}</Sheet>;
}
