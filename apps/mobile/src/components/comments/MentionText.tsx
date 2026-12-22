import { Text, type TextStyle } from "react-native";
import { router } from "expo-router";
import { Txt } from "../ui";
import { C, FONT } from "../../lib/theme";
import { textDir } from "../../lib/textDir";

export type Mention = { handle: string; id: string; username: string };
const RE = /@([a-zA-Z0-9_.]{3,32})/g;
/**
 * نص بإشارات قابلة للضغط: الإشارة المخزنة في الخادم (لا النص فقط) تفتح حساب الشخص الحالي،
 * فتبقى صحيحة حتى لو غيّر اسم المستخدم لاحقاً.
 */
export function MentionText({ body, mentions, rtl, style, numberOfLines }: { body: string; mentions?: Mention[]; rtl: boolean; style?: TextStyle; numberOfLines?: number }) {
  const map = new Map((mentions ?? []).map((m) => [m.handle.toLowerCase(), m]));
  const parts: Array<string | { text: string; m: Mention }> = [];
  let last = 0;
  for (const x of body.matchAll(RE)) {
    const m = map.get(x[1].toLowerCase());
    if (!m) continue;
    if (x.index! > last) parts.push(body.slice(last, x.index));
    // عزل اتجاه الاسم اللاتيني داخل نص عربي حتى يظهر "@name" لا "name@"
    parts.push({ text: `\u2066@${m.username}\u2069`, m });
    last = x.index! + x[0].length;
  }
  if (last < body.length) parts.push(body.slice(last));
  const dir = textDir(body, rtl);
  return (
    <Txt numberOfLines={numberOfLines} style={[{ writingDirection: dir, textAlign: dir === "rtl" ? "right" : "left" }, style]}>
      {parts.map((p, i) => typeof p === "string" ? p : (
        <Text key={i} testID="mention-link" accessibilityRole="link" onPress={() => router.push(`/u/${p.m.username}`)} style={{ color: C.violet, fontFamily: FONT.semibold }}>{p.text}</Text>
      ))}
    </Txt>
  );
}
