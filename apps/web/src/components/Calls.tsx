import { createContext, lazy, Suspense, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { setHeld } from "../lib/playback";
import { api, ApiError } from "../lib/api";
import { useAuth } from "../lib/auth";
import { errorText } from "../lib/errors";
import { useI18n } from "../lib/i18n";
import { getSocket } from "../lib/realtime";
import { Avatar, Spinner, useToast } from "./ui";
import { Icon } from "./Icon";
import { loadTonePrefs, playCallTone, startRingback, startRingtone } from "../lib/tones";
// مكتبة الوسائط (LiveKit) ثقيلة: تُحمَّل عند بدء مكالمة فقط لا مع أول صفحة
const RtcRoom = lazy(() => import("./RtcRoom"));

type Card = { id: string; username: string; displayName: string; avatarUrl: string | null; verifiedType?: string | null };
type Party = Card & { state: string; screenSharing: boolean; ringingAt?: string | null };
/** تأكيد للخادم أن الدعوة وصلت إلى هذا الجهاز وأنه يرن الآن (فيرى المتصل «يرن الآن…») */
const ackRinging = (callId: string) => { void api(`/calls/${callId}/ringing`, { body: {} }).catch(() => {}); };
type Media = "voice" | "video";
type Ringing = { callId: string; media: Media; caller: Card; group?: boolean };
type Active = { id: string; media: Media; rtc: { url: string; token: string }; outgoing: boolean };
type Ctx = { start: (conversationId: string, media: Media) => Promise<void>; inCall: boolean };

const CallCtx = createContext<Ctx>({ start: async () => {}, inCall: false });
export const useCalls = () => useContext(CallCtx);

/** رنين المكالمة الواردة بالنغمة التي اختارها المستخدم (مع الاهتزاز إن كان مفعّلاً) */
function useRingtone(on: boolean) {
  useEffect(() => {
    if (!on) return;
    let h: { stop: () => void } | null = null, dead = false;
    loadTonePrefs().finally(() => { if (!dead) h = startRingtone(); });
    return () => { dead = true; h?.stop(); };
  }, [on]);
}
/** نغمة انتظار المتصل ما دام الطرف الآخر لم يردّ بعد */
function useRingback(on: boolean) {
  useEffect(() => { if (!on) return; const h = startRingback(); return () => h.stop(); }, [on]);
}

/**
 * المكالمات على مستوى التطبيق كله: نافذة رنين للمكالمات الواردة (ردّ/رفض)، ومكالمة عائمة تبقى أثناء التنقل بين الصفحات.
 * الإشارات من الخادم عبر Socket.IO (call:incoming/joined/left/declined/ended)، والوسائط عبر LiveKit.
 */
export function CallProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const { t } = useI18n();
  const toast = useToast();
  const [ringing, setRinging] = useState<Ringing | null>(null);
  const [active, setActive] = useState<Active | null>(null);
  useEffect(() => { setHeld("call", !!ringing || !!active); }, [ringing, active]);
  const [parties, setParties] = useState<Party[]>([]);
  const [status, setStatus] = useState("ringing");
  const [expanded, setExpanded] = useState(false);
  const activeRef = useRef<Active | null>(null);
  const partiesRef = useRef<Party[]>([]);
  useEffect(() => { activeRef.current = active; }, [active]);
  useEffect(() => { partiesRef.current = parties; }, [parties]);
  useRingtone(!!ringing);

  const loadParties = useCallback(async (id: string) => {
    try {
      const r = await api<{ call: { status: string }; participants: Party[] }>(`/calls/${id}`);
      if (activeRef.current?.id !== id) return;
      setParties(r.participants); setStatus(r.call.status);
    } catch { /* تُحدَّث عند الحدث التالي */ }
  }, []);
  const begin = useCallback((a: Active) => { activeRef.current = a; setActive(a); setParties([]); setStatus(a.outgoing ? "ringing" : "active"); loadParties(a.id); }, [loadParties]);

  // عند فتح الموقع: مكالمة ما زالت ترنّ لي (مثلاً بعد النقر على إشعار)
  useEffect(() => {
    if (!user) return;
    api<{ items: { id: string; status: string; myState: string; direction: string; media: Media; initiator: Card }[] }>("/calls/active").then((r) => {
      const inc = r.items.find((c) => c.status === "ringing" && c.myState === "invited" && c.direction === "incoming");
      if (inc) { setRinging({ callId: inc.id, media: inc.media, caller: inc.initiator }); ackRinging(inc.id); }
    }, () => {});
  }, [user]);

  useEffect(() => {
    const so = getSocket();
    if (!so || !user) return;
    const mine = (id: string) => activeRef.current?.id === id;
    const onIncoming = (p: Ringing) => { if (mine(p.callId)) return; setRinging(p); ackRinging(p.callId); };
    const onEnded = (p: { callId: string; status: string; reason?: string }) => {
      setRinging((r) => (r?.callId === p.callId ? null : r));
      if (!mine(p.callId)) return;
      activeRef.current = null; setActive(null); setExpanded(false);
      playCallTone(p.status === "declined" || p.status === "missed" ? "busy" : "end");
      toast(t(p.status === "declined" ? "calls.declined" : p.reason === "unreachable" ? "calls.unreachable" : p.status === "missed" ? "calls.missed" : "calls.ended"));
    };
    const onChange = (p: { callId: string }) => { if (mine(p.callId)) loadParties(p.callId); };
    // إشعار عابر بانضمام طرف أو مغادرته أو بدئه مشاركة الشاشة
    const announce = (key: string) => (p: { callId: string; userId: string; sharing?: boolean }) => {
      if (!mine(p.callId)) return;
      const name = partiesRef.current.find((x) => x.id === p.userId)?.displayName;
      if (name && p.userId !== user.id && p.sharing !== false) toast(t(key, { name }));
      loadParties(p.callId);
    };
    const onJoined = announce("calls.joined"), onLeft = announce("calls.left"), onScreen = announce("calls.sharing");
    so.on("call:incoming", onIncoming); so.on("call:ended", onEnded);
    so.on("call:joined", onJoined); so.on("call:left", onLeft); so.on("call:declined", onChange); so.on("call:screen-share", onScreen); so.on("call:ringing", onChange);
    return () => {
      so.off("call:incoming", onIncoming); so.off("call:ended", onEnded);
      so.off("call:joined", onJoined); so.off("call:left", onLeft); so.off("call:declined", onChange); so.off("call:screen-share", onScreen); so.off("call:ringing", onChange);
    };
  }, [user, loadParties, t, toast]);

  const leave = useCallback(async () => {
    const a = activeRef.current;
    if (!a) return;
    activeRef.current = null; setActive(null); setExpanded(false);
    playCallTone("end");
    await api(`/calls/${a.id}/leave`, { body: {} }).catch(() => {});
  }, []);
  const join = useCallback(async (id: string, media: Media) => {
    const r = await api<{ rtc: { url: string; token: string } }>(`/calls/${id}/join`, { body: {} });
    begin({ id, media, rtc: r.rtc, outgoing: false });
  }, [begin]);

  const start = useCallback(async (conversationId: string, media: Media) => {
    if (activeRef.current) { toast(t("calls.busy")); return; }
    try {
      const r = await api<{ call: { id: string }; rtc: { url: string; token: string } }>("/calls", { body: { conversationId, media } });
      begin({ id: r.call.id, media, rtc: r.rtc, outgoing: true });
    } catch (e) {
      // مكالمة جماعية جارية في هذه المحادثة: ننضم إليها بدل بدء أخرى
      const callId = e instanceof ApiError && e.code === "call_in_progress" ? (e.details as { callId?: string } | undefined)?.callId : undefined;
      if (callId) { try { await join(callId, media); return; } catch (x) { toast(errorText(x, t)); return; } }
      toast(e instanceof ApiError && e.code === "message_request_pending" ? t("calls.requestPending") : errorText(e, t));
    }
  }, [begin, join, t, toast]);

  const accept = async () => {
    const rg = ringing;
    if (!rg) return;
    setRinging(null);
    if (activeRef.current) await leave();
    try { await join(rg.callId, rg.media); } catch (e) { toast(errorText(e, t)); }
  };
  const decline = async () => {
    const rg = ringing;
    if (!rg) return;
    setRinging(null);
    await api(`/calls/${rg.callId}/decline`, { body: {} }).catch(() => {});
  };

  const others = parties.filter((p) => p.id !== user?.id);
  const people = Object.fromEntries(parties.map((p) => [p.id, { name: p.displayName, avatarUrl: p.avatarUrl }]));
  const waiting = !!active?.outgoing && status === "ringing" && !others.some((p) => p.state === "joined");
  // «جارٍ الاتصال…» حتى يؤكد جهاز الطرف الآخر أنه يرن، ثم «يرن الآن…» مع نغمة الانتظار
  const rangOut = waiting && others.some((p) => !!p.ringingAt);
  useRingback(rangOut);
  // اتصال ناجح: نغمة قصيرة لحظة ردّ الطرف الآخر على مكالمة صادرة
  const wasWaiting = useRef(false);
  useEffect(() => { if (wasWaiting.current && !waiting && active) playCallTone("connect"); wasWaiting.current = waiting; }, [waiting, active]);
  const ringLabel = (m: Media) => t(m === "video" ? "calls.incomingVideo" : "calls.incomingVoice");
  return (
    <CallCtx.Provider value={{ start, inCall: !!active }}>
      {children}
      {ringing && (
        <div className="call-ring" role="alertdialog" aria-label={ringLabel(ringing.media)}>
          <div className="row-2">
            <span className="ring-avatar"><Avatar src={ringing.caller.avatarUrl} name={ringing.caller.displayName} size={56} /></span>
            <div className="grow" style={{ minWidth: 0 }}>
              <b className="ellipsis" style={{ display: "block" }}>{ringing.caller.displayName}</b>
              <div className="small muted">{ringLabel(ringing.media)}{ringing.group ? ` · ${t("calls.group")}` : ""}</div>
            </div>
          </div>
          <div className="row">
            <button className="btn btn-danger grow" onClick={decline}><Icon name="phone-off" size={18} /> {t("calls.decline")}</button>
            <button className="btn btn-success grow" onClick={accept} autoFocus><Icon name={ringing.media === "video" ? "video" : "phone"} size={18} /> {t("calls.accept")}</button>
          </div>
        </div>
      )}
      {active && (
        <section className={`call-dock ${expanded ? "expanded" : ""}`} aria-label={t(active.media === "video" ? "messages.video" : "messages.call")}>
          <div className="call-head">
            <div className="row" style={{ gap: 4 }}>{others.slice(0, 3).map((p) => <Avatar key={p.id} src={p.avatarUrl} name={p.displayName} size={28} />)}</div>
            <div className="grow" style={{ minWidth: 0 }}>
              <b className="ellipsis" style={{ display: "block" }}>{others.map((p) => p.displayName).join("، ") || "…"}</b>
              <div className="xs muted" role="status">{waiting ? <span data-testid="call-status" data-stage={rangOut ? "ringing" : "connecting"}>{rangOut ? t("calls.ringingNow") : t("calls.calling")}</span> : t("calls.participants", { n: others.filter((p) => p.state === "joined").length + 1 })}</div>
            </div>
            <button className="icon-btn" onClick={() => setExpanded((x) => !x)} aria-label={expanded ? t("calls.minimize") : t("calls.expand")} title={expanded ? t("calls.minimize") : t("calls.expand")}><Icon name={expanded ? "chevron" : "layers"} /></button>
          </div>
          <Suspense fallback={<div className="center" style={{ padding: 16 }}><Spinner /></div>}>
            <RtcRoom url={active.rtc.url} token={active.rtc.token} video={active.media === "video"} people={people} onLeave={leave} leaveLabel={t("calls.hangUp")}
              onScreenChange={(sharing) => { api(`/calls/${active.id}/screen-share`, { body: { sharing } }).catch(() => {}); }} />
          </Suspense>
        </section>
      )}
    </CallCtx.Provider>
  );
}
