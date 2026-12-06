import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useI18n } from "../lib/i18n";
import { api } from "../lib/api";
import { timeAgo } from "../lib/format";
import { getSocket } from "../lib/realtime";
import { Async, Avatar, Empty, Tabs, useAsync } from "../components/ui";
import { Icon } from "../components/Icon";

type N = { id: string; type: string; actor: any; entityType: string | null; entityId: string | null; data: Record<string, any>; readAt: string | null; createdAt: string };
const href = (n: N) => n.entityType === "post" ? `/post/${n.entityId}` : n.entityType === "conversation" ? `/messages/${n.entityId}` : n.actor && ["follow", "follow_request", "friend_request", "friend_accept"].includes(n.type) ? `/u/${n.actor.username}` : n.entityType === "live" ? `/live/${n.entityId}` : n.entityType === "game_session" ? `/games/session/${n.entityId}` : n.entityType === "community" ? `/c/${n.entityId}` : "#";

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
        <div className="stack-1">{d.items.map((n) => (
          <Link key={n.id} to={href(n)} className="card row-2" style={{ background: n.readAt ? "var(--surface)" : "rgba(118,82,214,.08)", margin: 0 }}>
            {n.actor ? <Avatar src={n.actor.avatarUrl} name={n.actor.displayName} size={44} /> : <span className="state-icon" style={{ width: 44, height: 44, margin: 0 }}><Icon name="bell" /></span>}
            <div className="grow"><span className="bold">{n.actor?.displayName ?? ""}</span> <span className="muted">{label(n)}</span><div className="faint xs">{timeAgo(n.createdAt, t)}</div></div>
            {!n.readAt && <span className="dot" style={{ background: "var(--purple)" }} />}
          </Link>))}</div>)}
      </Async>
    </main>
  );
}
