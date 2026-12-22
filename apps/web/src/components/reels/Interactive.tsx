import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../../lib/api";
import { useAuth } from "../../lib/auth";
import { errorText } from "../../lib/errors";
import { useI18n } from "../../lib/i18n";
import { Sheet, useToast } from "../ui";
import { StaticSticker, type Sticker } from "../stories/StoryCanvas";

/** ملصقات الريل التفاعلية للمشاهد (نفس التطبيق): تصويت مرة واحدة ثم النتائج، وسؤال تصل إجابته لصاحب الريل فقط */
export function useReelStickers(postId: string, active: boolean, hasInteractive: boolean) {
  const { t } = useI18n();
  const { user } = useAuth();
  const toast = useToast();
  const nav = useNavigate();
  const [counts, setCounts] = useState<Record<number, Record<string, number>>>({});
  const [mine, setMine] = useState<Record<number, string>>({});
  const [asking, setAsking] = useState<{ i: number; prompt: string } | null>(null);
  const [answer, setAnswer] = useState("");
  const loaded = useRef(false);
  useEffect(() => {
    if (!active || !hasInteractive || !user || loaded.current) return;
    loaded.current = true;
    api<{ polls: Array<{ stickerIndex: number; value: string; n: number }>; mine: Array<{ stickerIndex: number; value: string }> }>(`/posts/${postId}/interactions`).then((r) => {
      const c: Record<number, Record<string, number>> = {};
      for (const p of r.polls) (c[p.stickerIndex] ??= {})[p.value] = p.n;
      setCounts(c); setMine(Object.fromEntries(r.mine.map((m) => [m.stickerIndex, m.value])));
    }, () => {});
  }, [active, hasInteractive, user, postId]);
  const vote = async (i: number, value: string) => {
    if (!user) { nav("/login"); return; }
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
  const stop = (e: React.SyntheticEvent) => e.stopPropagation();
  const render = (s: Sticker, i: number) => {
    if (s.type === "poll") {
      if (mine[i]) return <StaticSticker s={s} results={counts[i] ?? { [mine[i]]: 1 }} />;
      return (
        <div className="story-sticker poll" data-testid="reel-poll" onClick={stop}>
          <b dir="auto">{s.question}</b>
          {s.options.map((o) => <button key={o} type="button" className="poll-opt-s" onClick={() => vote(i, o)} dir="auto" data-testid="reel-poll-option" aria-label={`${t("re.interact.vote")}: ${o}`}><span>{o}</span></button>)}
        </div>
      );
    }
    if (s.type === "question") return <button type="button" className="story-sticker question" onClick={(e) => { stop(e); if (!user) nav("/login"); else setAsking({ i, prompt: s.prompt }); }} data-testid="reel-question"><b dir="auto">{s.prompt}</b><span className="q-ph">…</span></button>;
    return <StaticSticker s={s} />;
  };
  const sheet = asking ? (
    <Sheet title={asking.prompt} onClose={() => setAsking(null)} footer={<button className="btn btn-primary btn-block" disabled={!answer.trim()} onClick={send} data-testid="reel-answer-send">{t("common.send")}</button>}>
      <textarea className="textarea" autoFocus value={answer} onChange={(e) => setAnswer(e.target.value)} maxLength={500} placeholder={t("re.interact.answerPh")} dir="auto" data-testid="reel-answer" />
    </Sheet>
  ) : null;
  return { render, sheet };
}
