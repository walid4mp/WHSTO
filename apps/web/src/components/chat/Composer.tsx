import { useEffect, useRef, useState, type ReactNode } from "react";
import { useI18n } from "../../lib/i18n";
import { api } from "../../lib/api";
import { errorText } from "../../lib/errors";
import { fmtDate } from "../../lib/format";
import { giftAsset } from "../../lib/svga";
import { EMOJI_CATS, emojisOf, pushRecentEmoji, recentEmoji } from "../../lib/emoji";
import { Avatar, Loading, Sheet, useToast } from "../ui";
import { Icon } from "../Icon";

type Msg = Record<string, any>;

/** عنصر في قائمة الإرفاق: لا يظهر إلا ما يعمل فعلاً في هذه المحادثة */
export type AttachItem = { key: string; icon: string; label: string; tone: string; onSelect: () => void; badge?: number };

/** قائمة (+) فوق شريط الكتابة: صور وفيديو، كاميرا، ملف، موقع، استطلاع، هدية، جدولة، ملاحظات، مسودة، خيارات الرسالة */
export function AttachMenu({ items, onClose }: { items: AttachItem[]; onClose: () => void }) {
  const { t } = useI18n();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelector<HTMLButtonElement>("button")?.focus();
    const k = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.stopPropagation(); onClose(); return; }
      const btns = [...(ref.current?.querySelectorAll<HTMLButtonElement>("button") ?? [])];
      const i = btns.indexOf(document.activeElement as HTMLButtonElement);
      const rtl = getComputedStyle(ref.current ?? document.body).direction === "rtl";
      const step = e.key === "ArrowDown" ? 4 : e.key === "ArrowUp" ? -4 : e.key === "ArrowRight" ? (rtl ? -1 : 1) : e.key === "ArrowLeft" ? (rtl ? 1 : -1) : 0;
      if (step && i >= 0) { e.preventDefault(); btns[Math.max(0, Math.min(btns.length - 1, i + step))]?.focus(); }
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  return (
    <>
      <div className="cmp-pop-backdrop" onClick={onClose} />
      <div ref={ref} className="attach-menu" role="menu" aria-label={t("cmp.attach")} data-testid="attach-menu">
        {items.map((it) => (
          <button key={it.key} type="button" role="menuitem" className="attach-item" onClick={() => { onClose(); it.onSelect(); }} data-testid={`attach-${it.key}`}>
            <span className={`attach-ic tone-${it.tone}`}><Icon name={it.icon} size={22} />{!!it.badge && <i className="attach-badge">{it.badge}</i>}</span>
            <span className="attach-label">{it.label}</span>
          </button>
        ))}
      </div>
    </>
  );
}

type Sticker = { id: string; url: string; packId: string };
type Pack = { id: string; name: string; coverUrl?: string | null; stickers: Sticker[] };
type Gif = { id: string; url: string; preview: string; width: number; height: number; title: string };

/** لوحة التعبير: رموز تعبيرية، ملصقات المستخدم، و GIF (فقط إن كان مزود GIF مضبوطاً على الخادم) */
export function ExpressionPanel({ gifProvider, onEmoji, onSticker, onGif, onClose }: {
  gifProvider: string | null; onEmoji: (e: string) => void; onSticker: (s: Sticker) => Promise<void>; onGif: (g: Gif) => Promise<void>; onClose: () => void;
}) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const [tab, setTab] = useState<"emoji" | "stickers" | "gif">("emoji");
  const [cat, setCat] = useState(recentEmoji().length ? "recent" : "smileys");
  const [recent, setRecent] = useState(recentEmoji);
  const [stk, setStk] = useState<{ packs: Pack[]; recent: Sticker[] } | null | "error">(null);
  const [pack, setPack] = useState<string>("recent");
  const [gq, setGq] = useState("");
  const [gifs, setGifs] = useState<Gif[] | null | "error">(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  useEffect(() => {
    if (tab !== "stickers" || stk) return;
    api<{ packs: Pack[]; recent: Sticker[] }>("/me/stickers").then((r) => { setStk(r); if (!r.recent.length && r.packs[0]) setPack(r.packs[0].id); }, () => setStk("error"));
  }, [tab, stk]);
  useEffect(() => {
    if (tab !== "gif" || !gifProvider) return;
    setGifs(null);
    const tm = setTimeout(() => {
      api<{ items: Gif[] }>("/gifs/search", { query: { q: gq.trim() || undefined, locale } }).then((r) => setGifs(r.items), () => setGifs("error"));
    }, gq ? 350 : 0);
    return () => clearTimeout(tm);
  }, [tab, gq, gifProvider, locale]);
  const pick = (e: string) => { pushRecentEmoji(e); setRecent(recentEmoji()); onEmoji(e); };
  const run = async (f: () => Promise<void>) => { if (busy) return; setBusy(true); try { await f(); onClose(); } catch (e) { toast(errorText(e, t)); } finally { setBusy(false); } };
  const emojiList = cat === "recent" ? recent : emojisOf(EMOJI_CATS.find((c) => c.key === cat)?.list ?? "");
  const stickers = stk && stk !== "error" ? (pack === "recent" ? stk.recent : stk.packs.find((p) => p.id === pack)?.stickers ?? []) : [];
  return (
    <>
      <div className="cmp-pop-backdrop" onClick={onClose} />
      <div className="expr-panel" role="dialog" aria-label={t("cmp.expressions")} data-testid="expr-panel">
        <div className="expr-tabs" role="tablist">
          <button type="button" role="tab" aria-selected={tab === "emoji"} className={tab === "emoji" ? "on" : ""} onClick={() => setTab("emoji")} data-testid="expr-tab-emoji"><Icon name="smile" size={16} /> {t("cmp.emoji")}</button>
          <button type="button" role="tab" aria-selected={tab === "stickers"} className={tab === "stickers" ? "on" : ""} onClick={() => setTab("stickers")} data-testid="expr-tab-stickers"><Icon name="star" size={16} /> {t("cmp.stickers")}</button>
          {gifProvider && <button type="button" role="tab" aria-selected={tab === "gif"} className={tab === "gif" ? "on" : ""} onClick={() => setTab("gif")} data-testid="expr-tab-gif"><b className="gif-mark">GIF</b></button>}
          <button type="button" className="icon-btn sm expr-close" onClick={onClose} aria-label={t("common.close")} title={t("common.close")}><Icon name="x" size={16} /></button>
        </div>
        {tab === "emoji" && (
          <>
            <div className="expr-cats" role="tablist" aria-label={t("cmp.emoji")}>
              {recent.length > 0 && <button type="button" role="tab" aria-selected={cat === "recent"} className={cat === "recent" ? "on" : ""} onClick={() => setCat("recent")} title={t("cmp.recent")} aria-label={t("cmp.recent")}><Icon name="clock" size={16} /></button>}
              {EMOJI_CATS.map((c) => <button key={c.key} type="button" role="tab" aria-selected={cat === c.key} className={cat === c.key ? "on" : ""} onClick={() => setCat(c.key)} title={t(`cmp.cat.${c.key}`)} aria-label={t(`cmp.cat.${c.key}`)}>{c.icon}</button>)}
            </div>
            <div className="expr-emoji" data-testid="emoji-grid">
              {emojiList.map((e) => <button key={e} type="button" onClick={() => pick(e)} aria-label={e}>{e}</button>)}
            </div>
          </>
        )}
        {tab === "stickers" && (
          stk === null ? <div style={{ padding: 16 }}><Loading lines={2} /></div>
          : stk === "error" ? <div className="expr-empty">{t("cmp.loadError")} <button type="button" className="btn btn-sm" onClick={() => setStk(null)}>{t("upload.retry")}</button></div>
          : (
            <>
              <div className="expr-cats">
                {stk.recent.length > 0 && <button type="button" className={pack === "recent" ? "on" : ""} onClick={() => setPack("recent")} title={t("cmp.recent")} aria-label={t("cmp.recent")}><Icon name="clock" size={16} /></button>}
                {stk.packs.filter((p) => p.stickers.length).map((p) => <button key={p.id} type="button" className={pack === p.id ? "on" : ""} onClick={() => setPack(p.id)} title={p.name} aria-label={p.name}><img src={giftAsset(p.coverUrl ?? p.stickers[0]?.url) ?? undefined} alt="" width={24} height={24} /></button>)}
              </div>
              {stickers.length === 0 ? <div className="expr-empty">{t("cmp.noStickers")}</div> : (
                <div className="sticker-grid" data-testid="sticker-grid">
                  {stickers.map((s) => <button key={s.id} type="button" disabled={busy} onClick={() => void run(() => onSticker(s))} data-testid="sticker-item"><img src={giftAsset(s.url) ?? undefined} alt="" loading="lazy" /></button>)}
                </div>
              )}
            </>
          )
        )}
        {tab === "gif" && gifProvider && (
          <>
            <input className="input" type="search" value={gq} onChange={(e) => setGq(e.target.value)} placeholder={t("cmp.searchGif")} aria-label={t("cmp.searchGif")} autoFocus data-testid="gif-search" style={{ margin: "8px 10px 0", width: "calc(100% - 20px)" }} />
            {gifs === null ? <div style={{ padding: 16 }}><Loading lines={2} /></div>
              : gifs === "error" ? <div className="expr-empty">{t("cmp.gifError")}</div>
              : gifs.length === 0 ? <div className="expr-empty">{t("chat.noResults")}</div>
              : <div className="gif-grid" data-testid="gif-grid">{gifs.map((g) => <button key={g.id} type="button" disabled={busy} onClick={() => void run(() => onGif(g))} title={g.title} data-testid="gif-item"><img src={g.preview || g.url} alt={g.title} loading="lazy" /></button>)}</div>}
            <div className="xs faint" style={{ textAlign: "center", padding: 4 }}>{t("cmp.poweredBy", { p: gifProvider === "giphy" ? "GIPHY" : "Tenor" })}</div>
          </>
        )}
      </div>
    </>
  );
}

/** قائمة الأعلى (⋮): معلومات المحادثة، البحث، تحديد الرسائل، كتم، تثبيت، أرشفة */
export function HeaderMenu({ items, onClose }: { items: Array<{ key: string; icon: string; label: string; onSelect: () => void; on?: boolean }>; onClose: () => void }) {
  const { t } = useI18n();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelector<HTMLButtonElement>("button")?.focus();
    const k = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const b = [...(ref.current?.querySelectorAll<HTMLButtonElement>("button") ?? [])];
        const i = b.indexOf(document.activeElement as HTMLButtonElement);
        b[(i + (e.key === "ArrowDown" ? 1 : -1) + b.length) % b.length]?.focus();
      }
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  return (
    <div className="msg-menu-backdrop" onClick={onClose}>
      <div ref={ref} className="msg-menu head-menu" role="menu" aria-label={t("cmp.more")} onClick={(e) => e.stopPropagation()} data-testid="head-menu">
        {items.map((it) => <button key={it.key} type="button" role="menuitem" aria-checked={it.on} onClick={() => { onClose(); it.onSelect(); }} data-testid={`head-${it.key}`}><Icon name={it.icon} size={18} /> {it.label}</button>)}
      </div>
    </div>
  );
}

/** معلومات الرسالة: وقت الإرسال والتعديل، ولرسائلي حالة كل عضو (قُرئت/وصلت/أُرسلت) كما تسمح بها إعدادات خصوصيته */
export function MessageInfoSheet({ m, members, me, onClose }: { m: Msg; members: Array<Record<string, any>>; me?: string; onClose: () => void }) {
  const { t, locale } = useI18n();
  const at = new Date(m.createdAt).getTime();
  const others = members.filter((u) => u.id !== me);
  const rows = others.map((u) => {
    const read = u.lastReadAt && new Date(u.lastReadAt).getTime() >= at ? u.lastReadAt : null;
    const del = u.lastDeliveredAt && new Date(u.lastDeliveredAt).getTime() >= at ? u.lastDeliveredAt : null;
    return { u, read, del };
  });
  const row = (label: string, v: ReactNode) => <div className="row between small" style={{ padding: "6px 0" }}><span className="muted">{label}</span><bdi>{v}</bdi></div>;
  return (
    <Sheet title={t("cmp.info")} onClose={onClose}>
      <div data-testid="msg-info">
        {row(t("cmp.sentAt"), fmtDate(m.createdAt, locale))}
        {m.editedAt && row(t("cmp.editedAt"), fmtDate(m.editedAt, locale))}
        {m.mine && (
          <div className="stack-1" style={{ marginTop: 10 }}>
            {rows.map(({ u, read, del }) => (
              <div key={u.id} className="row-2" data-testid="msg-info-row" data-state={read ? "read" : del ? "delivered" : "sent"}>
                <Avatar src={u.avatarUrl} name={u.displayName} size={32} open={false} />
                <span className="grow ellipsis"><b className="small">{u.displayName}</b></span>
                <span className="xs" style={{ color: read ? "var(--purple)" : undefined }}>
                  <Icon name={read || del ? "check-double" : "check"} size={14} /> {read ? `${t("cmp.readBy")} · ${fmtDate(read, locale)}` : del ? `${t("cmp.deliveredTo")} · ${fmtDate(del, locale)}` : t("cmp.notDelivered")}
                </span>
              </div>
            ))}
            <p className="xs faint">{t("cmp.receiptsNote")}</p>
          </div>
        )}
      </div>
    </Sheet>
  );
}

export const MSG_REPORT_REASONS = ["spam", "harassment", "hate", "violence", "nudity", "scam", "impersonation", "minor_safety", "other"] as const;
/** الإبلاغ عن رسالة: يُرسل للإدارة عبر نظام البلاغات الموجود */
export function ReportSheet({ m, onClose }: { m: Msg; onClose: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const go = async (reason: string) => {
    setBusy(true);
    try { await api("/reports", { body: { targetType: "message", targetId: m.id, reason } }); toast(t("report.sent")); onClose(); }
    catch (e) { toast(errorText(e, t)); } finally { setBusy(false); }
  };
  return (
    <Sheet title={t("cmp.reportTitle")} onClose={onClose}>
      <div className="stack-1" data-testid="report-sheet">
        {MSG_REPORT_REASONS.map((r) => <button key={r} type="button" className="option-card" disabled={busy} onClick={() => void go(r)} data-testid={`report-${r}`}><Icon name="flag" size={18} /><span><b>{t(`report.reasons.${r}`)}</b></span></button>)}
      </div>
    </Sheet>
  );
}
