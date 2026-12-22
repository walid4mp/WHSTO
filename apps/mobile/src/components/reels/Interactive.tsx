import { useEffect, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { router } from "expo-router";
import { api } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { errorText } from "../../lib/errors";
import { useI18n } from "../../lib/i18n";
import { FONT } from "../../lib/theme";
import { Button, Field, Sheet, useToast } from "../ui";
import { StaticSticker } from "../stories/StoryCanvas";
import type { Sticker } from "../stories/model";

type Counts = Record<number, Record<string, number>>;

/**
 * ملصقات الريل التفاعلية للمشاهدين: التصويت (مرة واحدة، والنتائج تظهر بعده) والإجابة عن سؤال (تصل لصاحب الريل فقط).
 * تُحمَّل النتائج عند ظهور الريل فقط، فلا طلبات زائدة أثناء التمرير.
 */
export function useReelStickers(postId: string, active: boolean, hasInteractive: boolean) {
  const { t } = useI18n();
  const { user } = useAuth();
  const toast = useToast();
  const [counts, setCounts] = useState<Counts>({});
  const [mine, setMine] = useState<Record<number, string>>({});
  const [asking, setAsking] = useState<{ i: number; prompt: string } | null>(null);
  const [answer, setAnswer] = useState("");
  const [loaded, setLoaded] = useState(false);
  /** آخر لمسة على ملصق: نقرة الإيقاف/الإعجاب على الفيديو تتجاهلها */
  const touchedAt = useRef(0);
  const touch = () => { touchedAt.current = Date.now(); };
  useEffect(() => {
    if (!active || !hasInteractive || !user || loaded) return;
    setLoaded(true);
    api<{ polls: Array<{ stickerIndex: number; value: string; n: number }>; mine: Array<{ stickerIndex: number; value: string }> }>(`/posts/${postId}/interactions`).then((r) => {
      const c: Counts = {};
      for (const p of r.polls) (c[p.stickerIndex] ??= {})[p.value] = p.n;
      setCounts(c); setMine(Object.fromEntries(r.mine.map((m) => [m.stickerIndex, m.value])));
    }, () => {});
  }, [active, hasInteractive, user, loaded, postId]);

  const vote = async (i: number, value: string) => {
    if (!user) { router.push("/login"); return; }
    if (mine[i]) return;
    setMine((m) => ({ ...m, [i]: value }));
    try {
      const r = await api<{ results: Array<{ value: string; n: number }> | null }>(`/posts/${postId}/interact`, { body: { stickerIndex: i, value } });
      if (r.results) setCounts((c) => ({ ...c, [i]: Object.fromEntries(r.results!.map((x) => [x.value, x.n])) }));
    } catch (e) { setMine((m) => { const n = { ...m }; delete n[i]; return n; }); toast(errorText(e, t)); }
  };
  const send = async () => {
    if (!asking || !answer.trim()) return;
    try { await api(`/posts/${postId}/interact`, { body: { stickerIndex: asking.i, value: answer.trim() } }); toast(t("re.interact.sent")); setAsking(null); setAnswer(""); }
    catch (e) { toast(errorText(e, t)); }
  };

  const render = (s: Sticker, i: number) => {
    if (s.type === "poll") {
      if (mine[i]) return <StaticSticker s={s} results={counts[i] ?? { [mine[i]]: 1 }} />;
      return (
        <View testID="reel-poll" style={{ minWidth: 160, maxWidth: 260, gap: 6, padding: 12, borderRadius: 14, backgroundColor: "rgba(255,255,255,0.95)" }}>
          <Text style={{ color: "#16131F", fontFamily: FONT.bold, fontSize: 15, textAlign: "center" }}>{s.question}</Text>
          {s.options.map((o) => (
            <Pressable key={o} onPressIn={touch} onPress={() => vote(i, o)} accessibilityRole="button" accessibilityLabel={`${t("re.interact.vote")}: ${o}`} testID="reel-poll-option"
              style={{ paddingVertical: 8, paddingHorizontal: 10, borderRadius: 10, backgroundColor: "#f0ecfa" }}>
              <Text style={{ color: "#16131F", fontFamily: FONT.bold, fontSize: 14, textAlign: "center" }}>{o}</Text>
            </Pressable>
          ))}
        </View>
      );
    }
    if (s.type === "question") return (
      <Pressable onPressIn={touch} onPress={() => (user ? setAsking({ i, prompt: s.prompt }) : router.push("/login"))} accessibilityRole="button" accessibilityLabel={`${t("re.interact.answer")}: ${s.prompt}`} testID="reel-question">
        <StaticSticker s={s} inert />
      </Pressable>
    );
    return <StaticSticker s={s} />;
  };
  const sheet = asking ? (
    <Sheet title={asking.prompt} onClose={() => setAsking(null)}>
      <Field autoFocus value={answer} onChangeText={setAnswer} maxLength={500} placeholder={t("re.interact.answerPh")} multiline testID="reel-answer" />
      <Button full title={t("common.send")} disabled={!answer.trim()} onPress={send} testID="reel-answer-send" />
    </Sheet>
  ) : null;
  const recentlyTouched = () => Date.now() - touchedAt.current < 600;
  return { render, sheet, recentlyTouched };
}
