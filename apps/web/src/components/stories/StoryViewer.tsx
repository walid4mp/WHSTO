import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../../lib/api";
import { errorText } from "../../lib/errors";
import { useI18n } from "../../lib/i18n";
import { useAuth } from "../../lib/auth";
import { isReduced } from "../../lib/motion";
import { timeAgo } from "../../lib/format";
import { ActionSheet, Avatar, Sheet, Spinner, Verified, useAsync, useToast } from "../ui";
import { Icon } from "../Icon";
import GiftPicker from "../Gifts";
import { ShareSheet } from "../ShareSheet";
import { REPORT_REASONS } from "../PostMenu";
import { StoryCanvas, StaticSticker, mediaSrc, type Sticker, type StoryData } from "./StoryCanvas";
import { StorySettingsSheet } from "./StorySettings";
import { AddToHighlight } from "./Highlights";

/** نفس تفاعلات التطبيق */
export const REACTIONS = ["❤️", "🔥", "😂", "😮", "😢", "👏"];
export type StoryAuthor = { id: string; username: string; displayName: string; avatarUrl: string | null; verifiedType?: string | null };
export type StoryGroup = { author: StoryAuthor; stories: StoryData[]; hasUnseen?: boolean; isSelf: boolean; title?: string };

const HOLD_MS = 220;
const isExpired = (s: StoryData) => !!s.expiresAt && new Date(s.expiresAt).getTime() < Date.now();

type Panel = null | "insights" | "settings" | "options" | "highlight" | "share" | "gift" | "report" | { question: number };

/**
 * عارض القصص: نقرة للتالي/السابق، ضغط مطوّل للإيقاف، سحب أفقي بين الأشخاص، سحب للأسفل للإغلاق، سحب للأعلى للرد.
 * الأسهم والمسافة وM وEsc من لوحة المفاتيح. الصورة والنص يُعرضان حسب المدة التي اختارها صاحب القصة، والفيديو حسب طوله بعد القص.
 */
export function StoryViewer({ groups: initial, start, startStory, onClose, viaTransition, onChanged }: {
  groups: StoryGroup[]; start: number; startStory?: number; onClose: () => void; viaTransition?: boolean; onChanged?: () => void;
}) {
  const { t, dir } = useI18n();
  const { user } = useAuth();
  const toast = useToast();
  const rtl = dir === "rtl";
  const [groups, setGroups] = useState(initial);
  const [gi, setGi] = useState(start);
  const [si, setSi] = useState(() => startStory ?? Math.max(0, initial[start]?.stories.findIndex((s) => !s.seen) ?? 0));
  const [slide, setSlide] = useState<"next" | "prev" | null>(null);
  const [pct, setPct] = useState(0);
  const [hold, setHold] = useState(false);
  const [manualPause, setManualPause] = useState(false);
  const [typing, setTyping] = useState(false);
  const [panel, setPanel] = useState<Panel>(null);
  const [muted, setMuted] = useState(false);
  const [ready, setReady] = useState(false);
  const [hidden, setHidden] = useState(typeof document !== "undefined" && document.hidden);
  const [reply, setReply] = useState("");
  const [floats, setFloats] = useState<Array<{ k: number; emoji: string; x: number }>>([]);
  const [pollResults, setPollResults] = useState<Record<string, Record<string, number>>>({});
  const floatSeq = useRef(0);
  const replyInput = useRef<HTMLInputElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const elapsed = useRef(0);

  const g = groups[gi];
  const s = g?.stories[si];
  const own = !!s && !!user && (s.authorId ?? g.author.id) === user.id;
  const expired = s ? isExpired(s) : false;
  const paused = hold || manualPause || typing || panel !== null || hidden || !ready;

  const close = useCallback(() => { onClose(); }, [onClose]);
  const goNext = useCallback(() => {
    if (!g) return;
    if (si + 1 < g.stories.length) setSi(si + 1);
    else if (gi + 1 < groups.length) { setSlide("next"); setGi(gi + 1); setSi(Math.max(0, groups[gi + 1].stories.findIndex((x) => !x.seen))); }
    else close();
  }, [g, si, gi, groups, close]);
  const goPrev = useCallback(() => {
    if (si > 0) setSi(si - 1);
    else if (gi > 0) { setSlide("prev"); setGi(gi - 1); setSi(0); }
    else { elapsed.current = 0; setPct(0); }
  }, [si, gi]);
  const nextGroup = () => { if (gi + 1 < groups.length) { setSlide("next"); setGi(gi + 1); setSi(0); } else close(); };
  const prevGroup = () => { if (gi > 0) { setSlide("prev"); setGi(gi - 1); setSi(0); } };

  // قصة جديدة: تصفير التقدم وتسجيل المشاهدة (لا تُسجل لصاحبها ولا للقصص المنتهية في الأبرز)
  useEffect(() => {
    elapsed.current = 0; setPct(0); setReady(s?.type === "text"); setReply("");
    if (s && !own && !s.seen && !expired) {
      api(`/stories/${s.id}/view`, { method: "POST" }).catch(() => {});
      setGroups((gs) => gs.map((x, i) => (i === gi ? { ...x, stories: x.stories.map((y, j) => (j === si ? { ...y, seen: true } : y)) } : x)));
    }
  }, [s?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // صورة لم تُحمَّل خلال 8 ثوانٍ: لا نعلق العارض
  useEffect(() => { if (ready || !s) return; const h = setTimeout(() => setReady(true), 8000); return () => clearTimeout(h); }, [ready, s]);
  useEffect(() => { const f = () => setHidden(document.hidden); document.addEventListener("visibilitychange", f); return () => document.removeEventListener("visibilitychange", f); }, []);

  // مؤقت الصور والنصوص
  useEffect(() => {
    if (!s || s.type === "video" || paused) return;
    const total = Math.max(3, Math.min(15, s.durationSec ?? 5)) * 1000;
    let last = performance.now(), raf = 0;
    const tick = (now: number) => {
      elapsed.current += Math.max(0, now - last); last = Math.max(last, now);
      const f = Math.min(1, elapsed.current / total);
      setPct(f);
      if (f >= 1) { goNext(); return; }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [s, paused, goNext]);

  // لوحة المفاتيح
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (panel !== null || typing) { if (e.key === "Escape" && typing) replyInput.current?.blur(); return; }
      if (e.key === "Escape") close();
      else if (e.key === "ArrowRight") (rtl ? goPrev : goNext)();
      else if (e.key === "ArrowLeft") (rtl ? goNext : goPrev)();
      else if (e.key === " ") { e.preventDefault(); setManualPause((p) => !p); }
      else if (e.key.toLowerCase() === "m") setMuted((m) => !m);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [panel, typing, rtl, goNext, goPrev, close]);

  // اللمس والفأرة
  const down = useRef<{ x: number; y: number; t: number; timer: number; held: boolean } | null>(null);
  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const d = { x: e.clientX, y: e.clientY, t: Date.now(), timer: 0, held: false };
    d.timer = window.setTimeout(() => { d.held = true; setHold(true); }, HOLD_MS);
    down.current = d;
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const d = down.current; down.current = null;
    if (!d) return;
    clearTimeout(d.timer);
    setHold(false);
    const dx = e.clientX - d.x, dy = e.clientY - d.y;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy)) { ((dx < 0) !== rtl ? nextGroup : prevGroup)(); return; }
    if (dy > 90) { close(); return; }
    if (dy < -60) { swipeUp(); return; }
    if (d.held) return;
    const r = frame.current?.getBoundingClientRect();
    if (!r) return;
    const rel = (e.clientX - r.left) / r.width;
    const startSide = rtl ? rel > 0.7 : rel < 0.3;
    (startSide ? goPrev : goNext)();
  };
  const swipeUp = () => {
    if (own) { setPanel("insights"); return; }
    if (s?.allowReplies !== false && !expired) replyInput.current?.focus();
    else if (s?.allowShare !== false) setPanel("share");
    else toast(t("stories.replyOff"));
  };

  if (!g || !s) return null;
  const next = g.stories[si + 1] ?? groups[gi + 1]?.stories[0];

  const send = async () => {
    const body = reply.trim();
    if (!body) return;
    try { await api(`/stories/${s.id}/reply`, { body: { body } }); setReply(""); replyInput.current?.blur(); toast(t("stories.replySent")); } catch (e) { toast(errorText(e, t)); }
  };
  const react = async (r: string) => {
    const k = ++floatSeq.current;
    if (!isReduced()) setFloats((f) => [...f.slice(-6), { k, emoji: r, x: 30 + ((k * 23) % 40) }]);
    try { await api(`/stories/${s.id}/react`, { body: { reaction: r } }); } catch (e) { toast(errorText(e, t)); }
  };
  const vote = async (i: number, value: string) => {
    try {
      const r = await api<{ results: Array<{ value: string; n: number }> | null }>(`/stories/${s.id}/interact`, { body: { stickerIndex: i, value } });
      setPollResults((p) => ({ ...p, [`${s.id}:${i}`]: Object.fromEntries((r.results ?? []).map((x) => [x.value, x.n])) }));
      toast(t("stories.voted"));
    } catch (e) { toast(errorText(e, t)); }
  };
  const remove = async () => {
    if (!window.confirm(t("stories.deleteConfirm"))) return;
    try {
      await api(`/stories/${s.id}`, { method: "DELETE" });
      toast(t("stories.deleted"));
      onChanged?.();
      const left = g.stories.filter((x) => x.id !== s.id);
      if (!left.length) { const rest = groups.filter((_, i) => i !== gi); if (!rest.length) { close(); return; } setGroups(rest); setGi(Math.min(gi, rest.length - 1)); setSi(0); return; }
      setGroups((gs) => gs.map((x, i) => (i === gi ? { ...x, stories: left } : x)));
      setSi(Math.min(si, left.length - 1));
    } catch (e) { toast(errorText(e, t)); }
  };
  const report = async (reason: string) => {
    try { await api("/reports", { body: { targetType: "story", targetId: s.id, reason } }); toast(t("report.sent")); } catch (e) { toast(errorText(e, t)); }
  };

  const renderSticker = (st: Sticker, i: number) => {
    if (own || expired) return <StaticSticker s={st} />;
    if (st.type === "poll") {
      const res = pollResults[`${s.id}:${i}`];
      return res ? <StaticSticker s={st} results={res} /> : (
        <div className="story-sticker poll" onPointerDown={(e) => e.stopPropagation()} onPointerUp={(e) => e.stopPropagation()}>
          <b dir="auto">{st.question}</b>
          {st.options.map((o) => <button key={o} type="button" className="poll-opt-s" onClick={() => vote(i, o)} dir="auto" data-testid="story-poll-opt"><span>{o}</span></button>)}
        </div>
      );
    }
    if (st.type === "question") {
      return (
        <button type="button" className="story-sticker question" onPointerDown={(e) => e.stopPropagation()} onPointerUp={(e) => e.stopPropagation()} onClick={() => setPanel({ question: i })} data-testid="story-question">
          <b dir="auto">{st.prompt}</b><span className="q-ph">{t("stories.answer")}</span>
        </button>
      );
    }
    return <StaticSticker s={st} />;
  };

  const ownerActions = [
    ...(!expired ? [{ label: t("stories.settings"), icon: "settings", onSelect: () => setPanel("settings") }] : []),
    { label: t("stories.addToHighlight"), icon: "star", onSelect: () => setPanel("highlight") },
    ...(s.allowShare !== false || own ? [{ label: t("stories.share"), icon: "send", onSelect: () => setPanel("share") }] : []),
    { label: t("stories.remove"), icon: "trash", destructive: true, onSelect: () => { setPanel(null); void remove(); } },
  ];
  const viewerActions = [
    ...(s.allowShare !== false ? [{ label: t("stories.share"), icon: "send", onSelect: () => setPanel("share") }] : []),
    { label: t("report.title"), icon: "flag", destructive: true, onSelect: () => setPanel("report") },
  ];

  return (
    <div className="story-viewer" role="dialog" aria-modal="true" aria-label={g.author.displayName} data-vt={viaTransition ? "" : undefined} data-testid="story-viewer">
      {gi > 0 && <button className="story-side prev" onClick={prevGroup} aria-label={t("stories.prev")}><Icon name="chevron" size={22} /></button>}
      <div ref={frame} key={gi} className={`story-frame${slide ? ` slide-${slide}` : ""}`} onAnimationEnd={() => setSlide(null)}>
        <StoryCanvas
          story={s} playing={!paused} muted={muted} renderSticker={renderSticker}
          onReady={() => setReady(true)} onVideoProgress={(f) => setPct(f)} onVideoEnd={goNext}
        >
          <div className="story-tap" onPointerDown={onPointerDown} onPointerUp={onPointerUp} onPointerCancel={() => { if (down.current) clearTimeout(down.current.timer); down.current = null; setHold(false); }} onContextMenu={(e) => e.preventDefault()} data-testid="story-tap" />
        </StoryCanvas>
        <div className={`story-chrome${hold ? " faded" : ""}`}>
          <div className="story-progress" aria-hidden="true">{g.stories.map((x, i) => <span key={x.id}><i style={{ width: i < si ? "100%" : i === si ? `${pct * 100}%` : 0 }} /></span>)}</div>
          <div className="story-head">
            <Avatar src={g.author.avatarUrl} name={g.author.displayName} size={34} userId={g.author.id} showStory={false} open={false} />
            <span className="grow" style={{ minWidth: 0 }}>
              <span className="row bold" style={{ gap: 4 }}><span className="ellipsis">{g.title ?? g.author.displayName}</span>{!g.title && <Verified type={g.author.verifiedType} />}</span>
              {s.createdAt && <span className="xs" style={{ opacity: 0.8 }}>{timeAgo(s.createdAt, t)}{expired ? ` · ${t("stories.expiredTag")}` : ""}</span>}
            </span>
            {(s.type === "video" || s.music) && <button className="icon-btn" onClick={() => setMuted((m) => !m)} aria-label={muted ? t("stories.soundOn") : t("stories.soundOff")} aria-pressed={muted}><Icon name="volume" size={20} />{muted && <span className="mute-slash" aria-hidden="true" />}</button>}
            <button className="icon-btn" onClick={() => setManualPause((p) => !p)} aria-label={paused && manualPause ? t("stories.play") : t("stories.pause")} data-testid="story-pause"><Icon name={manualPause ? "play" : "pause"} size={20} /></button>
            <button className="icon-btn" onClick={() => setPanel("options")} aria-label={t("stories.options")} data-testid="story-options"><Icon name="more" size={20} /></button>
            <button className="icon-btn" onClick={close} aria-label={t("common.close")} data-testid="story-close"><Icon name="x" size={22} /></button>
          </div>
        </div>
        {own ? (
          <div className="story-foot own">
            <button className="btn btn-sm story-glass" onClick={() => setPanel("insights")} data-testid="story-insights"><Icon name="eye" size={16} />{s.viewCount ?? 0} · {t("stories.viewers")}</button>
            <button className="btn btn-sm story-glass" onClick={() => setPanel("highlight")}><Icon name="star" size={16} />{t("stories.addToHighlight")}</button>
          </div>
        ) : !expired && (
          <div className="story-foot">
            <div className="story-reacts">{REACTIONS.map((r) => <button key={r} type="button" onClick={() => react(r)} aria-label={r}>{r}</button>)}</div>
            <div className="row" style={{ gap: 6 }}>
              {s.allowReplies !== false ? (
                <input ref={replyInput} className="input story-reply" placeholder={t("stories.reply")} aria-label={t("stories.reply")} value={reply} maxLength={1000} dir="auto"
                  onFocus={() => setTyping(true)} onBlur={() => setTyping(false)} onChange={(e) => setReply(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void send(); }} data-testid="story-reply" />
              ) : <span className="grow xs story-glass" style={{ padding: "10px 14px", borderRadius: 20 }}>{t("stories.replyOff")}</span>}
              {reply.trim() ? <button className="icon-btn story-glass" onClick={send} aria-label={t("common.send")} data-testid="story-reply-send"><Icon name="send" /></button> : <>
                <button className="icon-btn story-glass" onClick={() => setPanel("gift")} aria-label={t("stories.gift")} data-testid="story-gift"><Icon name="gift" /></button>
                {s.allowShare !== false && <button className="icon-btn story-glass" onClick={() => setPanel("share")} aria-label={t("stories.share")} data-testid="story-share"><Icon name="send" /></button>}
              </>}
            </div>
          </div>
        )}
        <div className="fx-floats" aria-hidden="true">{floats.map((f) => <span key={f.k} className="fx-float" data-testid="story-float" style={{ insetInlineStart: `${f.x}%` }} onAnimationEnd={() => setFloats((x) => x.filter((y) => y.k !== f.k))}>{f.emoji}</span>)}</div>
        {hold && <div className="story-hold-hint" aria-hidden="true"><Icon name="pause" size={28} /></div>}
      </div>
      {gi + 1 < groups.length && <button className="story-side next" onClick={nextGroup} aria-label={t("stories.next")}><Icon name="chevron" size={22} /></button>}
      {/* تحميل مسبق للقصة التالية */}
      {next?.media && (next.type === "video" ? <video src={mediaSrc(next.media) ?? undefined} preload="auto" muted hidden /> : <link rel="preload" as="image" href={mediaSrc(next.media) ?? undefined} />)}

      {panel === "options" && <ActionSheet title={t("stories.options")} actions={own ? ownerActions : viewerActions} onClose={() => setPanel(null)} />}
      {panel === "report" && <ActionSheet title={t("report.title")} actions={REPORT_REASONS.map((r) => ({ label: t(`report.reasons.${r}`), onSelect: () => { void report(r); } }))} onClose={() => setPanel(null)} />}
      {panel === "insights" && <Insights storyId={s.id} stickers={s.stickers ?? []} onClose={() => setPanel(null)} />}
      {panel === "settings" && <StorySettingsSheet story={s} onClose={() => setPanel(null)} onSaved={(p) => { setGroups((gs) => gs.map((x, i) => (i === gi ? { ...x, stories: x.stories.map((y) => (y.id === s.id ? { ...y, ...p } : y)) } : x))); onChanged?.(); }} />}
      {panel === "highlight" && <AddToHighlight storyId={s.id} onClose={() => setPanel(null)} />}
      {panel === "share" && <ShareSheet storyId={s.id} onClose={() => setPanel(null)} />}
      {panel === "gift" && <GiftPicker receiverId={g.author.id} storyId={s.id} onClose={() => setPanel(null)} />}
      {typeof panel === "object" && panel !== null && <QuestionSheet storyId={s.id} index={panel.question} prompt={(s.stickers?.[panel.question] as { prompt?: string })?.prompt ?? ""} onClose={() => setPanel(null)} />}
    </div>
  );
}

function QuestionSheet({ storyId, index, prompt, onClose }: { storyId: string; index: number; prompt: string; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [v, setV] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (!v.trim()) return;
    setBusy(true);
    try { await api(`/stories/${storyId}/interact`, { body: { stickerIndex: index, value: v.trim() } }); toast(t("stories.answered")); onClose(); } catch (e) { toast(errorText(e, t)); } finally { setBusy(false); }
  };
  return (
    <Sheet title={prompt} onClose={onClose} footer={<button className="btn btn-primary btn-block" disabled={!v.trim() || busy} onClick={submit} data-testid="question-send">{busy ? <Spinner /> : <Icon name="send" size={18} />}{t("common.send")}</button>}>
      <textarea className="input" rows={3} autoFocus maxLength={500} placeholder={t("stories.answer")} value={v} onChange={(e) => setV(e.target.value)} dir="auto" data-testid="question-input" />
    </Sheet>
  );
}

type Insight = { viewCount: number; reactions: number; replies: number; viewers: Array<StoryAuthor & { reaction: string | null; viewedAt: string }>; interactions: Array<StoryAuthor & { stickerIndex: number; kind: string; value: string }> };

/** لصاحب القصة: المشاهدون وتفاعلاتهم وإجابات الملصقات */
function Insights({ storyId, stickers, onClose }: { storyId: string; stickers: Sticker[]; onClose: () => void }) {
  const { t } = useI18n();
  const s = useAsync(() => api<Insight>(`/stories/${storyId}/insights`), [storyId]);
  const d = s.data;
  return (
    <Sheet title={t("stories.viewers")} onClose={onClose}>
      {!d ? (s.error ? <div className="state">{t("common.error")}</div> : <div className="state"><Spinner /></div>) : (
        <div className="stack" data-testid="story-insights-list">
          <div className="row" style={{ gap: 8, justifyContent: "space-around", textAlign: "center" }}>
            <div><div className="h3">{d.viewCount}</div><div className="faint xs">{t("stories.views")}</div></div>
            <div><div className="h3">{d.reactions}</div><div className="faint xs">{t("stories.reactions")}</div></div>
            <div><div className="h3">{d.replies}</div><div className="faint xs">{t("stories.replies")}</div></div>
          </div>
          {d.interactions.length > 0 && (
            <div>
              <div className="small bold" style={{ marginBottom: 6 }}>{t("stories.interactions")}</div>
              {stickers.map((st, i) => {
                const items = d.interactions.filter((x) => x.stickerIndex === i);
                if (!items.length) return null;
                if (st.type === "poll") {
                  const counts = Object.fromEntries(st.options.map((o) => [o, items.filter((x) => x.value === o).length]));
                  return <div key={i} style={{ marginBottom: 8 }}><StaticSticker s={st} results={counts} inert /></div>;
                }
                return (
                  <div key={i} className="stack" style={{ gap: 4, marginBottom: 8 }}>
                    <b className="small" dir="auto">{st.type === "question" ? st.prompt : ""}</b>
                    {items.map((x, j) => <div key={j} className="row" style={{ gap: 8 }}><Avatar src={x.avatarUrl} name={x.displayName} size={24} /><span className="small grow" dir="auto"><b>{x.displayName}</b> · {x.value}</span></div>)}
                  </div>
                );
              })}
            </div>
          )}
          {d.viewers.length ? d.viewers.map((v) => (
            <div key={v.id} className="row" style={{ gap: 10 }}>
              <Avatar src={v.avatarUrl} name={v.displayName} size={36} userId={v.id} open={false} />
              <span className="grow" style={{ minWidth: 0 }}><span className="bold ellipsis" style={{ display: "block" }}>{v.displayName}</span><span className="faint xs"><bdi>@{v.username}</bdi> · {timeAgo(v.viewedAt, t)}</span></span>
              {v.reaction && <span style={{ fontSize: 22 }}>{v.reaction}</span>}
            </div>
          )) : <div className="muted small" style={{ textAlign: "center", padding: 16 }}>{t("stories.noViewers")}</div>}
        </div>
      )}
    </Sheet>
  );
}
