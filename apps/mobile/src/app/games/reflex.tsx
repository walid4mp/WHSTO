import { useEffect, useRef, useState } from "react";
import { Platform, Pressable, View } from "react-native";
import { router } from "expo-router";
import { fmtNum } from "@whsto/i18n";
import { api } from "../../lib/api";
import { useI18n } from "../../lib/i18n";
import { C, G, R, S } from "../../lib/theme";
import { Button, Card, ErrorState, Gradient, Header, Notice, Screen, Txt } from "../../components/ui";

const ROUNDS = 5;
const now = () => (globalThis.performance?.now ? globalThis.performance.now() : Date.now());
/** react-native-web يؤخر onPressIn بـ50ms ويُسقطه في النقرات الأسرع من ذلك؛ على الهاتف لا تأخير أصلاً */
const NO_PRESS_DELAY = (Platform.OS === "web" ? { delayPressIn: 0 } : {}) as object;

/**
 * لعبة ردّة الفعل (نفس قواعد الويب): 5 جولات، والنقاط = 100 ناقص (الزمن بالمللي ÷ 5).
 * الخادم يفتح الجلسة ويقيس مدتها كاملة ويرفض النتائج غير الممكنة.
 */
export default function ReflexGame() {
  const { t, locale } = useI18n();
  const [phase, setPhase] = useState<"idle" | "wait" | "go" | "done">("idle");
  const [scores, setScores] = useState<number[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const [result, setResult] = useState<{ score: number; accepted: boolean } | null>(null);
  const [err, setErr] = useState<unknown>(null);
  const [starting, setStarting] = useState(false);
  const session = useRef<string | null>(null);
  const goAt = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const arm = () => {
    setPhase("wait");
    timer.current = setTimeout(() => { goAt.current = now(); setPhase("go"); }, 1500 + Math.random() * 2500);
  };
  const start = async () => {
    setErr(null); setResult(null); setScores([]); setMsg(null); setStarting(true);
    try { const r = await api<{ sessionId: string }>("/games/reflex/play", { body: {} }); session.current = r.sessionId; arm(); }
    catch (x) { setErr(x); }
    finally { setStarting(false); }
  };
  const finish = async (all: number[]) => {
    setPhase("done");
    try { setResult(await api<{ score: number; accepted: boolean }>(`/game-sessions/${session.current}/finish`, { body: { score: all.reduce((a, b) => a + b, 0) } })); }
    catch (x) { setErr(x); }
  };
  const tap = () => {
    if (phase === "wait") {
      // ضغط قبل الإشارة: الجولة بصفر نقاط
      clearTimeout(timer.current);
      const n = [...scores, 0];
      setScores(n); setMsg(t("games.tooSoon"));
      if (n.length >= ROUNDS) finish(n); else arm();
      return;
    }
    if (phase !== "go") return;
    const ms = Math.round(now() - goAt.current);
    const n = [...scores, Math.max(0, 100 - Math.floor(ms / 5))];
    setScores(n); setMsg(`${fmtNum(ms, locale)} ms`);
    if (n.length >= ROUNDS) finish(n); else arm();
  };

  const playing = phase === "wait" || phase === "go";
  return (
    <Screen>
      <Header title={t("games.names.reflex")} onBack={() => router.back()} />
      <View style={{ flex: 1, padding: S(2), gap: S(2) }}>
        {err ? <ErrorState error={err} onRetry={start} /> : null}
        {playing ? (
          <Pressable onPressIn={tap} {...NO_PRESS_DELAY} accessibilityRole="button" accessibilityLabel={phase === "go" ? t("games.reflexHint") : t("games.round", { n: scores.length + 1, total: ROUNDS })}
            style={{ flex: 1, borderRadius: R.xl, overflow: "hidden", borderWidth: 1, borderColor: C.border }}>
            {phase === "go"
              ? <Gradient colors={G.primary} style={{ flex: 1, alignItems: "center", justifyContent: "center" }}><Txt style={{ color: "#fff", fontSize: 64, lineHeight: 80, textAlign: "center" }}>!</Txt></Gradient>
              : <View style={{ flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: C.surface2 }}><Txt variant="title" style={{ textAlign: "center" }}>…</Txt></View>}
            <View style={{ position: "absolute", bottom: S(3), left: 0, right: 0, alignItems: "center" }}>
              <Txt variant="bold" style={{ textAlign: "center", color: phase === "go" ? "#fff" : C.text }}>{t("games.round", { n: scores.length + 1, total: ROUNDS })}{msg ? ` · ${msg}` : ""}</Txt>
            </View>
          </Pressable>
        ) : (
          <Card>
            {phase === "done" && !result && !err && <Txt variant="muted">{t("common.loading")}</Txt>}
            {result && (
              <View style={{ gap: S(1), marginBottom: S(1.5) }}>
                <Txt variant="title">{t("games.score")}: {fmtNum(result.score, locale)}</Txt>
                {!result.accepted && <Notice text={t("games.flagged")} />}
              </View>
            )}
            <Txt variant="muted" style={{ marginBottom: S(1.5) }}>{t("games.reflexHint")}</Txt>
            <Button title={result ? t("games.playAgain") : t("games.play")} icon="game" loading={starting} onPress={start} />
          </Card>
        )}
      </View>
    </Screen>
  );
}
