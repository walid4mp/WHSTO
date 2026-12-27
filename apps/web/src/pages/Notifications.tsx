import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useI18n } from "../lib/i18n";
import { api } from "../lib/api";
import { timeAgo } from "../lib/format";
import { errorText } from "../lib/errors";
import { getSocket } from "../lib/realtime";
import { Async, Avatar, Empty, useAsync, useToast } from "../components/ui";
import { Icon } from "../components/Icon";
import { stagger } from "../components/motion";
import { PeopleYouMayKnow } from "../components/Identity";

type Actor = { id: string; username: string; displayName: string; avatarUrl: string | null };
type N = { id: string; type: string; actor: Actor | null; entityType: string | null; entityId: string | null; data: Record<string, any>; readAt: string | null; createdAt: string;
  target?: { text?: string | null; thumb?: string | null; kind?: string | null; gone?: boolean } | null };
type Tab = "all" | "follows" | "interactions" | "messages" | "suggestions";
type Summary = { total: number; tabs: Record<Exclude<Tab, "all">, number> };
const TABS: Tab[] = ["all", "follows", "interactions", "messages", "suggestions"];
const FOLLOW_TYPES = ["follow", "follow_request", "friend_request", "friend_accept", "friend_suggestion", "contact_joined", "profile_visit"];
/** وجهة الإشعار (نفس منطق تطبيق الجوال في lib/links.ts) */
export const notifHref = (n: N) => {
  if (["gift_received", "recharge", "payout"].includes(n.type)) return "/wallet";
  if (n.type === "plan_sub") return "/subscriptions?tab=mine";
  if (n.type === "wallet_dispute") return "/wallet?tab=disputes";
  if (n.type === "moderation" || n.type === "moderation_appeal") return "/account-status";
  if (n.type === "report_update") return "/settings/safety";
  if (n.entityType === "relationship") return "/love";
  if (n.entityType === "campaign") return "/ads";
  if (n.actor && FOLLOW_TYPES.includes(n.type)) return `/u/${n.actor.username}`;
  if (!n.entityId) return null;
  return ({ post: `/post/${n.entityId}`, conversation: `/messages/${n.entityId}`, live: `/live/${n.entityId}`, voice_room: `/rooms/${n.entityId}`, game_session: `/games/session/${n.entityId}`, game_room: `/games/rooms/${n.entityId}`, community: `/c/${n.entityId}`, call: "/messages" } as Record<string, string>)[n.entityType ?? ""] ?? null;
};

export default function Notifications() {
  const { t } = useI18n();
  const toast = useToast();
  const nav = useNavigate();
  const [tab, setTab] = useState<Tab>("all");
  const s = useAsync(() => api<{ items: N[] }>("/notifications", { query: { tab: tab === "all" ? undefined : tab } }), [tab]);
  const [items, setItems] = useState<N[]>([]);
  const [sum, setSum] = useState<Summary | null>(null);
  const [handled, setHandled] = useState<Record<string, "accepted" | "declined">>({});
  useEffect(() => { if (s.data) setItems(s.data.items); }, [s.data]);
  const loadSum = useCallback(() => { api<Summary>("/notifications/summary").then(setSum).catch(() => {}); }, []);
  useEffect(loadSum, [loadSum]);
  // إشعار جديد أثناء فتح الصفحة: تحديث واحد مجمّع (لا طلبات متتالية عند وصول عدة إشعارات معاً)
  const timer = useRef<number | null>(null);
  useEffect(() => {
    const so = getSocket();
    const onNew = () => { if (timer.current) window.clearTimeout(timer.current); timer.current = window.setTimeout(() => { s.reload(); loadSum(); }, 400); };
    const onRead = (p: { ids: string[] | null }) => {
      const now = new Date().toISOString();
      setItems((xs) => xs.map((n) => (!n.readAt && (!p.ids || p.ids.includes(n.id)) ? { ...n, readAt: now } : n)));
      loadSum();
    };
    so?.on("notification", onNew); so?.on("notification:read", onRead);
    return () => { so?.off("notification", onNew); so?.off("notification:read", onRead); if (timer.current) window.clearTimeout(timer.current); };
  }, [s.reload, loadSum]); // eslint-disable-line react-hooks/exhaustive-deps

  const markRead = (ids?: string[]) => {
    const now = new Date().toISOString();
    setItems((xs) => xs.map((n) => (!n.readAt && (!ids || ids.includes(n.id)) ? { ...n, readAt: now } : n)));
    api<{ count: number }>("/notifications/read", { body: ids ? { ids } : {} }).then(() => loadSum()).catch(() => {});
  };
  const open = (n: N) => {
    if (!n.readAt) markRead([n.id]);
    const to = notifHref(n);
    if (to) nav(to);
  };
  const answer = async (n: N, action: "accept" | "decline") => {
    if (!n.actor) return;
    try { await api(`/me/follow-requests/${n.actor.id}/${action}`, { method: "POST" }); setHandled((h) => ({ ...h, [n.id]: action === "accept" ? "accepted" : "declined" })); if (!n.readAt) markRead([n.id]); }
    catch (x) { toast(errorText(x, t)); }
  };
  const label = (n: N) => {
    if (n.type === "follow" && n.data?.accepted) return t("notifications.followAccepted");
    if (n.type === "plan_sub" && n.data?.action) { const k = `subs.notif.${n.data.action}`; const v = t(k); if (v !== k) return v; }
    if (n.type === "wallet_dispute" && n.data?.status) return `${t("notifications.types.wallet_dispute")}: ${t(`ledger.dstatus.${n.data.status}`)}`;
    const k = `notifications.types.${n.type}`; const v = t(k); return v === k ? t("notifications.types.other") : v;
  };
  const preview = (n: N): string | null => {
    const p = n.data?.preview;
    if (n.type === "message") return p === "locked" ? t("notifications.msgLocked") : p === "ephemeral" ? t("notifications.msgEphemeral") : n.data?.textPreview ? String(p) : p ? t("notifications.msgMedia") : null;
    if (typeof p === "string" && p) return p;
    if (n.target?.gone) return t("notifications.gone");
    return n.target?.text ?? null;
  };
  const count = (k: Tab) => (sum ? (k === "all" ? sum.total : sum.tabs[k]) : 0);
  return (
    <main className="page">
      <div className="page-head">
        <h1 className="h2">{t("notifications.title")}</h1>
        <button className="btn btn-ghost btn-sm" onClick={() => markRead()} disabled={!sum?.total} data-testid="notif-read-all">{t("notifications.markAll")}</button>
      </div>
      <div className="tabs" role="tablist" data-testid="notif-tabs" style={{ overflowX: "auto", flexWrap: "nowrap" }}>
        {TABS.map((k) => (
          <button key={k} role="tab" aria-selected={tab === k} className={`tab ${tab === k ? "active" : ""}`} onClick={() => setTab(k)} data-testid={`notif-tab-${k}`} style={{ whiteSpace: "nowrap" }}>
            {t(`notifications.tabs.${k}`)}
            {count(k) > 0 && <span className="badge notif-badge" data-testid={`notif-count-${k}`} aria-label={t("notifications.unreadN", { n: count(k) })} style={{ marginInlineStart: 6 }}>{count(k) > 99 ? "99+" : count(k)}</span>}
          </button>
        ))}
      </div>
      {tab === "suggestions" && <div style={{ marginBottom: 16 }}><PeopleYouMayKnow limit={9} withScope={false} /></div>}
      <Async s={s}>{() => items.length === 0 ? (tab === "suggestions" ? null : <Empty icon="bell" title={t("notifications.empty")} />) : (
        <div className="stack-1" data-testid="notif-list">{items.map((n, i) => {
          const pv = preview(n); const to = notifHref(n); const h = handled[n.id];
          return (
            <div key={n.id} role={to ? "link" : undefined} tabIndex={to ? 0 : undefined} onClick={() => open(n)} onKeyDown={(e) => { if (e.key === "Enter") open(n); }}
              className="card row-2 appear" data-testid="notif-row" data-read={n.readAt ? "1" : "0"} data-type={n.type}
              style={{ background: n.readAt ? "var(--surface)" : "var(--purple-soft)", margin: 0, cursor: to ? "pointer" : "default", alignItems: "flex-start", ...stagger(i) }}>
              {n.actor
                ? <Link to={`/u/${n.actor.username}`} onClick={(e) => { e.stopPropagation(); if (!n.readAt) markRead([n.id]); }} aria-label={t("notifications.openProfile", { name: n.actor.displayName })} data-testid="notif-avatar"><Avatar src={n.actor.avatarUrl} name={n.actor.displayName} size={44} /></Link>
                : <span className="state-icon" style={{ width: 44, height: 44, margin: 0, flex: "none" }}><Icon name="bell" /></span>}
              <div className="grow" style={{ minWidth: 0 }}>
                <div><span className="bold">{n.actor?.displayName ?? ""}</span> <span className="muted">{label(n)}</span></div>
                {pv && <div className="small ellipsis" data-testid="notif-preview" style={{ maxWidth: "100%", opacity: n.target?.gone ? 0.6 : 1 }}>{pv}</div>}
                <div className="faint xs">{timeAgo(n.createdAt, t)}</div>
                {n.type === "follow_request" && n.actor && (
                  <div className="row" style={{ gap: 6, marginTop: 6 }} onClick={(e) => e.stopPropagation()}>
                    {h ? <span className="xs muted">{t(`notifications.${h}`)}</span> : <>
                      <button className="btn btn-primary btn-sm" onClick={() => void answer(n, "accept")} data-testid="notif-accept">{t("notifications.accept")}</button>
                      <button className="btn btn-ghost btn-sm" onClick={() => void answer(n, "decline")}>{t("notifications.decline")}</button>
                    </>}
                  </div>
                )}
              </div>
              {n.target?.thumb && <img src={n.target.thumb} alt="" loading="lazy" style={{ width: 48, height: 48, objectFit: "cover", borderRadius: 8, flex: "none" }} />}
              {!n.readAt && <span className="dot" aria-hidden style={{ background: "var(--purple)", flex: "none", marginTop: 6 }} />}
            </div>
          );
        })}</div>)}
      </Async>
    </main>
  );
}
