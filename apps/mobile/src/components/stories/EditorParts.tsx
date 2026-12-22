import { useRef, useState, type ReactNode } from "react";
import { View } from "react-native";
import { useI18n } from "../../lib/i18n";
import { Button, Field, Sheet } from "../ui";
import { centeredBox } from "./StoryCanvas";
import { PeoplePicker } from "./Privacy";
import { clamp, type Sticker } from "./model";

/** أجزاء المحرر المشتركة بين القصص والريلز (نفس السلوك في المحررين) */
/** عنصر يُسحب داخل الإطار (نص أو رمز أو ملصق) ويُختار بلمسة */
export function Draggable({ x, y, w, h, boxW, boxH, onMove, onSelect, children, testID }: { x: number; y: number; w: number; h: number; boxW: number; boxH: number; onMove: (x: number, y: number) => void; onSelect: () => void; children: ReactNode; testID?: string }) {
  const st = useRef({ px: 0, py: 0, x: 0, y: 0 });
  return (
    <View pointerEvents="box-none" style={centeredBox(x, y, w, h, boxW, boxH)}>
      <View testID={testID}
        onStartShouldSetResponder={() => true} onMoveShouldSetResponder={() => true} onResponderTerminationRequest={() => false}
        onResponderGrant={(e) => { st.current = { px: e.nativeEvent.pageX, py: e.nativeEvent.pageY, x, y }; onSelect(); }}
        onResponderMove={(e) => onMove(clamp(st.current.x + (e.nativeEvent.pageX - st.current.px) / w), clamp(st.current.y + (e.nativeEvent.pageY - st.current.py) / h))}>
        {children}
      </View>
    </View>
  );
}

export type StickerKind = "poll" | "question" | "mention" | "hashtag" | "link" | "location";
export function StickerForm({ kind, pos, onAdd, onClose }: { kind: StickerKind; pos: { x: number; y: number }; onAdd: (s: Sticker) => void; onClose: () => void }) {
  const { t } = useI18n();
  const [q, setQ] = useState("");
  const [opts, setOpts] = useState(["", ""]);
  if (kind === "mention") return <PeoplePicker single title={t("stories.mentionWho")} initial={[]} onDone={(u) => u[0] && onAdd({ type: "mention", userId: u[0].id, username: u[0].username, ...pos })} onClose={onClose} />;
  const valid = kind === "poll" ? !!q.trim() && opts.filter((o) => o.trim()).length >= 2 : kind === "link" ? /^https?:\/\/[^\s.]+\.[^\s]+$/i.test(q.trim()) : !!q.trim();
  const add = () => {
    if (!valid) return;
    const v = q.trim();
    if (kind === "poll") onAdd({ type: "poll", question: v.slice(0, 100), options: [...new Set(opts.map((o) => o.trim().slice(0, 40)).filter(Boolean))].slice(0, 4), ...pos });
    else if (kind === "question") onAdd({ type: "question", prompt: v.slice(0, 100), ...pos });
    else if (kind === "hashtag") onAdd({ type: "hashtag", tag: v.replace(/^#/, "").replace(/\s+/g, "_").slice(0, 60), ...pos });
    else if (kind === "location") onAdd({ type: "location", name: v.slice(0, 80), ...pos });
    else onAdd({ type: "link", url: v, ...pos });
  };
  const label = kind === "poll" ? t("stories.pollQuestion") : kind === "question" ? t("stories.questionPrompt") : kind === "hashtag" ? t("stories.hashtag") : kind === "location" ? t("re.locationPh") : t("stories.link");
  return (
    <Sheet title={kind === "location" ? t("re.stickerKinds.location") : t(`stories.sticker_${kind}`)} onClose={onClose}>
      <Field autoFocus placeholder={label} accessibilityLabel={label} value={q} onChangeText={setQ} maxLength={kind === "link" ? 300 : 100} autoCapitalize={kind === "link" ? "none" : "sentences"} keyboardType={kind === "link" ? "url" : "default"} testID="sticker-q" />
      {kind === "poll" && opts.map((o, i) => (
        <Field key={i} placeholder={t("stories.pollOption", { n: i + 1 })} value={o} maxLength={40} testID="sticker-opt"
          onChangeText={(v) => setOpts((l) => { const n = l.map((x, j) => (j === i ? v : x)); return n.length < 4 && n.every((x) => x.trim()) ? [...n, ""] : n; })} />
      ))}
      <Button full icon="plus" title={t("stories.addSticker")} disabled={!valid} onPress={add} testID="sticker-add" />
    </Sheet>
  );
}
