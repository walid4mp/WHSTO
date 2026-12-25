import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useI18n } from "../../lib/i18n";
import { api } from "../../lib/api";
import { errorText } from "../../lib/errors";
import { getSocket } from "../../lib/realtime";
import { ago, directionsUrl, fitView, metersToPx, openMapUrl, tilesFor, type LatLng } from "../../lib/geo";
import { getPosition, isSharingHere, onLiveSharesChange, startLocal, stopShare } from "../../lib/liveShare";
import { Modal, Sheet, useToast } from "../ui";
import { Icon } from "../Icon";
import { Choice, clock } from "./Ephemeral";

export type Loc = { live: boolean; active?: boolean; lat: number | null; lng: number | null; accuracy: number | null; label?: string | null; heading?: number | null; durationSec?: number | null; updatedAt?: string | null; expiresAt?: string | null; stoppedAt?: string | null; dest?: { lat: number; lng: number; radius: number; label: string | null; atDest: boolean | null } | null };
type Pin = LatLng & { id: string; label?: string; avatar?: string | null; accuracy?: number | null; me?: boolean };

/** خريطة خفيفة من بلاطات OSM مع علامات ونطاق الدقة واختيار نقطة بالنقر */
export function MiniMap({ pins, width, height, zoom, circle, onPick, testid }: { pins: Pin[]; width: number; height: number; zoom?: number; circle?: LatLng & { radius: number }; onPick?: (p: LatLng) => void; testid?: string }) {
  const { t } = useI18n();
  const pts = [...pins, ...(circle ? [circle] : [])];
  const v = fitView(pts, width, height, zoom ?? 16);
  const { tiles, toScreen, toLatLng } = tilesFor(v.center, v.z, width, height);
  return (
    <div className="mini-map" data-testid={testid} style={{ width, height, cursor: onPick ? "crosshair" : undefined }} dir="ltr"
      onClick={onPick ? (e) => { const r = e.currentTarget.getBoundingClientRect(); onPick(toLatLng(e.clientX - r.left, e.clientY - r.top)); } : undefined}>
      {tiles.map((tl) => <img key={tl.key} src={tl.url} alt="" draggable={false} loading="lazy" referrerPolicy="strict-origin-when-cross-origin" style={{ left: tl.left, top: tl.top }} onError={(e) => { e.currentTarget.style.visibility = "hidden"; }} />)}
      {circle && (() => { const c = toScreen(circle); const r = metersToPx(circle.radius, circle.lat, v.z); return <span className="mm-circle dest" style={{ left: c.x - r, top: c.y - r, width: r * 2, height: r * 2 }} />; })()}
      {pins.map((p) => {
        const s = toScreen(p);
        const r = p.accuracy ? Math.min(metersToPx(p.accuracy, p.lat, v.z), width) : 0;
        return (
          <span key={p.id}>
            {r > 8 && <span className="mm-circle" style={{ left: s.x - r, top: s.y - r, width: r * 2, height: r * 2 }} />}
            <span className={`mm-pin ${p.me ? "me" : ""}`} style={{ left: s.x, top: s.y }} title={p.label}>
              {p.avatar ? <img src={p.avatar} alt="" /> : <Icon name="location" size={16} />}
            </span>
          </span>
        );
      })}
      <span className="mm-attr">{t("loc.attribution")}</span>
    </div>
  );
}

/** عرض الحاوية الفعلي (الخريطة تملأ عرض اللوح دون أن تتجاوزه) */
function useWidth(max = 560) {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(300);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(Math.min(max, Math.floor(el.clientWidth))));
    ro.observe(el); setW(Math.min(max, Math.floor(el.clientWidth)));
    return () => ro.disconnect();
  }, [max]);
  return [ref, w] as const;
}

const DUR: Array<[number, string]> = [[900, "loc.m15"], [3600, "loc.h1"], [8 * 3600, "loc.h8"]];

/** لوح مشاركة الموقع: يطلب الإذن عند الفتح فقط، ثم موقع ثابت أو مباشر */
export function LocationSheet({ conversationId, onClose, onSent }: { conversationId: string; onClose: () => void; onSent: (m: any) => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [pos, setPos] = useState<GeolocationPosition | null>(null);
  const [err, setErr] = useState<"denied" | "unavailable" | null>(null);
  const [mode, setMode] = useState<"static" | "live">("static");
  const [dur, setDur] = useState<number>(900);
  const [custom, setCustom] = useState(false);
  const [destOn, setDestOn] = useState(false);
  const [dest, setDest] = useState<LatLng | null>(null);
  const [radius, setRadius] = useState(200);
  const [destLabel, setDestLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const [box, boxW] = useWidth();
  useEffect(() => {
    getPosition().then(setPos).catch((e: GeolocationPositionError) => setErr(e?.code === 1 ? "denied" : "unavailable"));
  }, []);
  const here = pos ? { lat: pos.coords.latitude, lng: pos.coords.longitude } : null;
  const send = async () => {
    if (!pos || !here) return;
    setBusy(true);
    try {
      const body: Record<string, unknown> = { lat: here.lat, lng: here.lng, accuracy: Math.round(pos.coords.accuracy), clientId: crypto.randomUUID() };
      if (mode === "live") body.live = { durationSec: dur, ...(destOn && dest ? { dest: { lat: dest.lat, lng: dest.lng, radius, ...(destLabel.trim() ? { label: destLabel.trim() } : {}) } } : {}) };
      const r = await api<{ message: any }>(`/conversations/${conversationId}/location`, { body });
      if (mode === "live" && r.message.location?.expiresAt) startLocal(r.message.id, r.message.location.expiresAt);
      onSent(r.message); onClose();
    } catch (e) { toast(errorText(e, t)); } finally { setBusy(false); }
  };
  return (
    <Sheet title={t("loc.share")} onClose={onClose} footer={
      <button type="button" className="btn btn-primary" data-testid="loc-send" disabled={!pos || busy || (mode === "live" && destOn && !dest)} onClick={() => void send()}>{mode === "live" ? t("loc.start") : t("loc.send")}</button>
    }>
      <div className="stack-1" data-testid="loc-sheet" ref={box} style={{ gap: 14, minWidth: 0 }}>
        {err ? <p className="alert alert-error" role="alert" data-testid="loc-error">{t(`loc.${err}`)}</p>
          : !here ? <p className="muted" role="status">{t("loc.locating")}</p>
          : <MiniMap testid="loc-preview" width={boxW} height={200} pins={[{ id: "me", ...here, accuracy: pos!.coords.accuracy, me: true }]} circle={mode === "live" && destOn && dest ? { ...dest, radius } : undefined} zoom={mode === "live" && destOn ? 14 : 16}
              onPick={mode === "live" && destOn ? setDest : undefined} />}
        {here && <span className="small muted">{t("loc.accuracy", { m: Math.round(pos!.coords.accuracy) })}</span>}
        <div className="stack-1" role="radiogroup" aria-label={t("loc.share")} style={{ gap: 8 }}>
          <button type="button" role="radio" aria-checked={mode === "static"} data-testid="loc-mode-static" className={`option-card ${mode === "static" ? "active" : ""}`} onClick={() => setMode("static")}>
            <Icon name="location" size={20} /><span><b>{t("loc.current")}</b><small className="muted">{t("loc.currentHint")}</small></span>
          </button>
          <button type="button" role="radio" aria-checked={mode === "live"} data-testid="loc-mode-live" className={`option-card ${mode === "live" ? "active" : ""}`} onClick={() => setMode("live")}>
            <Icon name="clock" size={20} /><span><b>{t("loc.live")}</b><small className="muted">{t("loc.liveHint")}</small></span>
          </button>
        </div>
        {mode === "live" && <>
          <Choice testid="loc-duration" label={t("loc.duration")} value={custom ? -1 : dur} items={[...DUR.map(([s, k]) => [s, t(k)] as [number, string]), [-1, t("loc.custom")]]} onChange={(v) => { if (v === -1) { setCustom(true); setDur(30 * 60); } else { setCustom(false); setDur(v); } }} />
          {custom && <input className="input" type="number" min={1} max={1440} defaultValue={30} aria-label={t("loc.customMin")} placeholder={t("loc.customMin")} onChange={(e) => { const n = Math.round(Number(e.target.value)); if (n >= 1 && n <= 1440) setDur(n * 60); }} />}
          <label className="row" style={{ gap: 8 }}><input type="checkbox" data-testid="loc-dest" checked={destOn} onChange={(e) => { setDestOn(e.target.checked); if (e.target.checked && !dest && here) setDest(here); }} /><span><b className="small">{t("loc.dest")}</b><br /><small className="muted">{t("loc.destHint")}</small></span></label>
          {destOn && <>
            <Choice testid="loc-radius" label={t("loc.radius")} value={radius} items={[100, 200, 500, 1000].map((m) => [m, `${m} m`] as [number, string])} onChange={setRadius} />
            <input className="input" maxLength={80} value={destLabel} onChange={(e) => setDestLabel(e.target.value)} placeholder={t("loc.destLabel")} aria-label={t("loc.destLabel")} />
          </>}
        </>}
        <p className="small muted" style={{ display: "flex", gap: 6 }}><Icon name="info" size={14} />{t("loc.privacy")}</p>
      </div>
    </Sheet>
  );
}

/** فقاعة الموقع في المحادثة */
export function LocationBubble({ m, now, mine }: { m: { id: string; location: Loc | null; sender?: { displayName: string; avatarUrl?: string | null } }; now: number; mine: boolean }) {
  const { t } = useI18n();
  const [confirm, setConfirm] = useState(false);
  const [, force] = useState(0);
  useEffect(() => onLiveSharesChange(() => force((x) => x + 1)), []);
  const l = m.location;
  if (!l) return <span className="muted">{t("messages.deleted")}</span>;
  const active = l.live && l.active && l.lat != null && (!l.expiresAt || new Date(l.expiresAt).getTime() > now);
  if (l.live && !active) return <div className="loc-ended" data-testid="loc-ended"><Icon name="location" size={18} /><span>{t("loc.ended")}</span></div>;
  const p = { lat: l.lat!, lng: l.lng! };
  return (
    <div className="loc-bubble" data-testid={l.live ? "loc-live" : "loc-static"}>
      <a href={openMapUrl(p)} target="_blank" rel="noopener noreferrer" aria-label={t("loc.openMap")}>
        <MiniMap width={250} height={140} pins={[{ id: m.id, ...p, accuracy: l.accuracy, avatar: l.live ? m.sender?.avatarUrl : undefined }]} circle={l.dest ? { lat: l.dest.lat, lng: l.dest.lng, radius: l.dest.radius } : undefined} zoom={l.dest ? 14 : 16} />
      </a>
      <div className="loc-info">
        <b>{l.live ? t("loc.liveTitle") : l.label || t("loc.static")}</b>
        {l.live ? <small data-testid="loc-meta">{t("loc.remaining", { t: clock(new Date(l.expiresAt!).getTime() - now) })} · {t("loc.updated", { t: ago(l.updatedAt, now, t) })}{l.dest?.atDest ? ` · ${t("loc.atDest")}` : ""}</small>
          : l.accuracy ? <small>{t("loc.accuracy", { m: Math.round(l.accuracy) })}</small> : null}
        <div className="row" style={{ gap: 8, marginTop: 4 }}>
          <a className="btn btn-sm" href={directionsUrl(p)} target="_blank" rel="noopener noreferrer">{t("loc.directions")}</a>
          {l.live && mine && <button type="button" className="btn btn-sm btn-danger" data-testid="loc-stop" onClick={() => setConfirm(true)}>{t("loc.stop")}</button>}
        </div>
        {l.live && mine && !isSharingHere(m.id) && <small className="muted">{t("loc.paused")}</small>}
      </div>
      {confirm && <Modal title={t("loc.stop")} onClose={() => setConfirm(false)}>
        <p>{t("loc.stopConfirm")}</p>
        <div className="row" style={{ gap: 8, justifyContent: "flex-end" }}>
          <button type="button" className="btn" onClick={() => setConfirm(false)}>{t("common.cancel")}</button>
          <button type="button" className="btn btn-danger" data-testid="loc-stop-confirm" onClick={() => { setConfirm(false); void stopShare(m.id); }}>{t("loc.stop")}</button>
        </div>
      </Modal>}
    </div>
  );
}

type LiveItem = { messageId: string; user?: { id: string; displayName: string; avatarUrl: string | null }; lat: number; lng: number; accuracy: number | null; updatedAt: string; expiresAt: string; mine: boolean; dest: Loc["dest"] };

/** خريطة المحادثة: كل من يشارك موقعه المباشر الآن، تتحدّث لحظياً */
export function LiveMapSheet({ conversationId, onClose }: { conversationId: string; onClose: () => void }) {
  const { t } = useI18n();
  const [items, setItems] = useState<LiveItem[] | null>(null);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    let alive = true;
    api<{ items: LiveItem[] }>(`/conversations/${conversationId}/locations`).then((r) => alive && setItems(r.items)).catch(() => alive && setItems([]));
    const s = getSocket();
    const up = (p: { messageId: string; conversationId: string; lat: number; lng: number; accuracy: number | null; updatedAt: string }) => { if (p.conversationId === conversationId) setItems((x) => (x ?? []).map((i) => (i.messageId === p.messageId ? { ...i, lat: p.lat, lng: p.lng, accuracy: p.accuracy, updatedAt: p.updatedAt } : i))); };
    const stop = (p: { messageId: string; conversationId: string }) => { if (p.conversationId === conversationId) setItems((x) => (x ?? []).filter((i) => i.messageId !== p.messageId)); };
    s?.on("location:update", up); s?.on("location:stopped", stop);
    const tm = setInterval(() => setNow(Date.now()), 15000);
    return () => { alive = false; s?.off("location:update", up); s?.off("location:stopped", stop); clearInterval(tm); };
  }, [conversationId]);
  const [box, boxW] = useWidth();
  const live = useMemo(() => (items ?? []).filter((i) => new Date(i.expiresAt).getTime() > now), [items, now]);
  return (
    <Sheet title={t("loc.map")} onClose={onClose}>
      <div className="stack-1" data-testid="live-map" ref={box} style={{ gap: 12, minWidth: 0 }}>
        {items === null ? <p className="muted">{t("loc.locating")}</p> : !live.length ? <p className="muted" data-testid="live-map-empty">{t("loc.mapEmpty")}</p> : <>
          <MiniMap width={boxW} height={280} pins={live.map((i) => ({ id: i.messageId, lat: i.lat, lng: i.lng, accuracy: i.accuracy, avatar: i.user?.avatarUrl, label: i.user?.displayName, me: i.mine }))} />
          <ul className="plain-list">
            {live.map((i) => (
              <li key={i.messageId} className="row" data-testid="live-map-item" style={{ gap: 10, padding: "6px 0" }}>
                {i.user?.avatarUrl ? <img className="avatar" src={i.user.avatarUrl} alt="" width={32} height={32} /> : <Icon name="location" size={20} />}
                <span style={{ flex: 1 }}><b>{i.mine ? t("loc.you") : i.user?.displayName}</b><br /><small className="muted">{t("loc.updated", { t: ago(i.updatedAt, now, t) })} · {t("loc.remaining", { t: clock(new Date(i.expiresAt).getTime() - now) })}{i.dest?.atDest ? ` · ${t("loc.atDest")}` : ""}</small></span>
                <a className="btn btn-sm" href={directionsUrl(i)} target="_blank" rel="noopener noreferrer">{t("loc.directions")}</a>
              </li>
            ))}
          </ul>
        </>}
      </div>
    </Sheet>
  );
}
