import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useI18n } from "../lib/i18n";
import { api } from "../lib/api";
import { timeAgo } from "../lib/format";
import { getSocket } from "../lib/realtime";
import { Async, Avatar, Empty, Tabs, useAsync } from "../components/ui";
import { Icon } from "../components/Icon";
import { stagger } from "../components/motion";

type N = { id: string; type: string; actor: any; entityType: string | null; entityId: string | null; data: Record<string, any>; readAt: string | null; createdAt: string };
const FOLLOW_TYPES = ["follow", "follow_request", "friend_request", "friend_accept", "friend_suggestion", "contact_joined"];
/** وجهة الإشعار (نفس منطق تطبيق الجوال في lib/links.ts) */
const href = (n: N) => {
  if (["gift_received", "recharge", "payout"].includes(n.type)) return "/wallet";
  if (n.entityType === "relationship") return "/love";
  if (n.entityType === "campaign") return "/ads";
  if (n.actor && FOLLOW_TYPES.includes(n.type)) return `/u/${n.actor.username}`;
  if (!n.entityId) return "#";
  return ({ post: `/post/${n.entityId}`, conversation: `/messages/${n.entityId}`, live: `/live/${n.entityId}`, voice_room: `/rooms/${n.entityId}`, game_session: `/games/session/${n.entityId}`, game_room: `/games/rooms/${n.entityId}`, community: `/c/${n.entityId}`, call: "/messages" } as Record<string, string>)[n.entityType ?? ""] ?? "#";
};

export default function Notifications() {
  const { t } = useI18n();
  const [tab, setTab] = useState<"all" | "unread">("all");
  const s = useAsync(() => api<{ items: N[] }>("/notifications", { query: { unread: tab === "unread" ? "true" : undefined } }), [tab]);
  useEffect(() => {
    const so = getSocket();
    const h = () => s.reload();
    so?.on("notification", h);
    return () => { so?.off("notification", h); };
  }, [s.reload]); // eslint-disable-line react-hooks/exhaustive-deps
  const markAll = async () => { await api("/notifications/read", { body: {} }).catch(() => {}); s.reload(); };
  const label = (n: N) => { const k = `notifications.types.${n.type}`; const v = t(k); return v === k ? t("notifications.types.other") : v; };
  return (
    <main className="page">
      <div className="page-head"><h1 className="h2">{t("notifications.title")}</h1><button className="btn btn-ghost btn-sm" onClick={markAll}>{t("notifications.markAll")}</button></div>
      <Tabs value={tab} onChange={setTab} items={[["all", t("notifications.all")], ["unread", t("notifications.unread")]]} />
      <Async s={s}>{(d) => d.items.length === 0 ? <Empty icon="bell" title={t("notifications.empty")} /> : (
        <div className="stack-1">{d.items.map((n, i) => (
          <Link key={n.id} to={href(n)} className="card row-2 appear" style={{ background: n.readAt ? "var(--surface)" : "var(--purple-soft)", margin: 0, ...stagger(i) }}>
            {n.actor ? <Avatar src={n.actor.avatarUrl} name={n.actor.displayName} size={44} userId={n.actor.id} /> : <span className="state-icon" style={{ width: 44, height: 44, margin: 0 }}><Icon name="bell" /></span>}
            <div className="grow"><span className="bold">{n.actor?.displayName ?? ""}</span> <span className="muted">{label(n)}</span><div className="faint xs">{timeAgo(n.createdAt, t)}</div></div>
            {!n.readAt && <span className="dot" style={{ background: "var(--purple)" }} />}
          </Link>))}</div>)}
      </Async>
    </main>
  );
}
