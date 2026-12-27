import { useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../lib/api";
import { useI18n, useLocalized } from "../lib/i18n";
import { fmtDate, fmtNum } from "../lib/format";
import { giftAsset } from "../lib/svga";
import { Async, Empty, UserLine, useAsync } from "./ui";

type Item = {
  id: string; quantity: number; coins: number; diamonds?: number; createdAt: string;
  gift: { id: string; slug: string; name: Record<string, string> | string; iconUrl: string | null };
  user: { id: string; username: string; displayName: string; avatarUrl?: string | null };
  liveId: string | null; voiceRoomId: string | null; gameRoomId: string | null; conversationId: string | null; postId: string | null; storyId: string | null;
};

/** أين أُرسلت الهدية: محادثة، منشور، قصة، بث، غرفة صوتية، أو غرفة ألعاب */
export function giftPlace(x: Pick<Item, "liveId" | "voiceRoomId" | "gameRoomId" | "conversationId" | "postId" | "storyId">): { key: string; href: string | null } {
  if (x.conversationId) return { key: "chat", href: `/messages/${x.conversationId}` };
  if (x.postId) return { key: "post", href: `/post/${x.postId}` };
  if (x.storyId) return { key: "story", href: null };
  if (x.liveId) return { key: "live", href: `/live/${x.liveId}` };
  if (x.voiceRoomId) return { key: "voice", href: `/rooms/${x.voiceRoomId}` };
  if (x.gameRoomId) return { key: "game", href: `/games/rooms/${x.gameRoomId}` };
  return { key: "profile", href: null };
}

/** سجل الهدايا المرسلة والمستلمة (المستلم يرى الماس المضاف، والمرسل يرى العملات المدفوعة) */
export function GiftHistory() {
  const { t, locale } = useI18n();
  const L = useLocalized();
  const [dir, setDir] = useState<"received" | "sent">("received");
  const s = useAsync(() => api<{ items: Item[] }>("/gifts/history", { query: { direction: dir } }), [dir]);
  return (
    <div className="stack" data-testid="gift-history">
      <div className="row" role="radiogroup" aria-label={t("giftLog.title")}>
        {(["received", "sent"] as const).map((k) => <button key={k} role="radio" aria-checked={dir === k} className={`chip ${dir === k ? "active" : ""}`} onClick={() => setDir(k)} data-testid={`gift-dir-${k}`}>{t(`giftLog.${k}`)}</button>)}
      </div>
      <Async s={s}>{(d) => d.items.length === 0 ? <Empty icon="gift" title={t(dir === "sent" ? "giftLog.emptySent" : "giftLog.emptyReceived")} /> : (
        <div className="stack-1">{d.items.map((x) => {
          const pl = giftPlace(x);
          const where = t(`giftLog.at.${pl.key}`);
          return (
            <div key={x.id} className="card row" style={{ gap: 12 }} data-testid="gift-log-row">
              {x.gift.iconUrl ? <img src={giftAsset(x.gift.iconUrl) ?? ""} alt="" width={44} height={44} loading="lazy" /> : <span style={{ fontSize: 32 }}>🎁</span>}
              <div className="grow stack-1" style={{ minWidth: 0 }}>
                <div className="row" style={{ gap: 6, flexWrap: "wrap" }}>
                  <b>{L(x.gift.name as never)}</b>{x.quantity > 1 && <span className="badge">×{fmtNum(x.quantity, locale)}</span>}
                  <span className="xs faint">· {pl.href ? <Link to={pl.href}>{where}</Link> : where}</span>
                </div>
                <UserLine u={x.user} size={28} sub={`${t(dir === "sent" ? "giftLog.to" : "giftLog.from")} · ${fmtDate(x.createdAt, locale)}`} />
              </div>
              <div className="stack-1" style={{ textAlign: "end" }} dir="ltr">
                {dir === "sent" ? <b style={{ color: "var(--danger)" }}>−{fmtNum(x.coins, locale)} 🪙</b> : <b style={{ color: "var(--success)" }}>+{fmtNum(x.diamonds ?? 0, locale)} 💎</b>}
              </div>
            </div>
          );
        })}</div>
      )}</Async>
    </div>
  );
}
