import { useEffect, useRef, useState } from "react";
import { api } from "../../lib/api";
import { errorText } from "../../lib/errors";
import { useI18n } from "../../lib/i18n";
import { convName, type Conv } from "../../lib/chat";
import { BG_ANIMS, BG_COLORS, BG_GRADIENTS, BG_PRESETS, chatBgStyle } from "../../lib/chatBg";
import { MESSAGE_TONES, playSound, type MessageTone } from "../../lib/tones";
import { uploadReady } from "../../lib/uploads";
import { Avatar, Loading, Modal, useAsync, useToast } from "../ui";
import { Icon } from "../Icon";

type Msg = Record<string, any>;
export const QUICK_REACTIONS = ["❤️", "😂", "😮", "😢", "🙏", "👍"];

/** شارات التفاعل تحت الفقاعة: العدد لكل رمز، ونقرة تبدّل تفاعلك */
export function Reactions({ m, me, onToggle }: { m: Msg; me?: string; onToggle: (emoji: string) => void }) {
  const list: Array<{ userId: string; type: string }> = m.reactions ?? [];
  if (!list.length) return null;
  const groups = new Map<string, { n: number; mine: boolean }>();
  for (const r of list) { const g = groups.get(r.type) ?? { n: 0, mine: false }; g.n++; if (r.userId === me) g.mine = true; groups.set(r.type, g); }
  return (
    <div className="reacts" data-testid="msg-reactions">
      {[...groups].map(([e, g]) => <button key={e} type="button" className={`react-chip ${g.mine ? "mine" : ""}`} onClick={() => onToggle(e)} aria-pressed={g.mine}>{e}{g.n > 1 && <b>{g.n}</b>}</button>)}
    </div>
  );
}

/** علامات الحالة لرسائلي: ✓ أُرسلت، ✓✓ قُرئت (حين يتجاوز وقت قراءة طرف آخر وقت الرسالة؛ يحترم إعداد إيصالات القراءة) */
export function Ticks({ m, readers }: { m: Msg; readers: Array<string | null> }) {
  const { t } = useI18n();
  const at = new Date(m.createdAt).getTime();
  const read = readers.some((r) => r && new Date(r).getTime() >= at);
  return <span className={`ticks ${read ? "read" : ""}`} title={read ? t("chat.read") : t("chat.sent")} aria-label={read ? t("chat.read") : t("chat.sent")} data-testid={read ? "tick-read" : "tick-sent"}><Icon name={read ? "check-double" : "check"} size={14} /></span>;
}

export type MenuAction = "reply" | "thread" | "bookmark" | "copy" | "edit" | "pin" | "forward" | "select" | "info" | "report" | "deleteMe" | "deleteAll";
/** قائمة الرسالة: تفاعلات سريعة + إجراءات، تُفتح بالنقر بزر الفأرة الأيمن أو الضغط المطوّل أو زر ⋯ */
export function MessageMenu({ m, x, y, canEdit, onReact, onAction, onClose }: { m: Msg; x: number; y: number; canEdit: boolean; onReact: (e: string) => void; onAction: (a: MenuAction) => void; onClose: () => void }) {
  const { t } = useI18n();
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y });
  useEffect(() => {
    const el = ref.current;
    if (el) { const r = { width: el.offsetWidth, height: el.offsetHeight }; /* الحجم دون تحويل حركة الفتح */ setPos({ left: Math.max(8, Math.min(x, window.innerWidth - r.width - 8)), top: Math.max(8, Math.min(y, window.innerHeight - r.height - 8)) }); el.querySelector<HTMLButtonElement>("button")?.focus(); }
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [x, y, onClose]);
  type It = [MenuAction, string, string, boolean?];
  const canFwd = m.kind !== "system" && m.kind !== "gift" && m.kind !== "poll" && !m.ephemeral && !(m.kind === "location" && m.location?.live);
  // ثلاث مجموعات: إجراءات سريعة، تنظيم، ثم إجراءات حساسة (إبلاغ/حذف) منفصلة بفاصل
  const groups: It[][] = [
    [
      ["reply", "reply", t("chat.reply")],
      ...(m.body ? [["copy", "copy", t("chat.copy")] as It] : []),
      ...(canFwd ? [["forward", "forward", t("chat.forward")] as It] : []),
      ...(canEdit ? [["edit", "edit", t("chat.edit")] as It] : []),
    ],
    [
      ...(!m.ephemeral && !m.threadRootId && m.kind !== "call" ? [["thread", "chat", m.thread?.count ? t("tools.viewThread") : t("tools.replyThread")] as It] : []),
      ["pin", "pin", m.pinned ? t("chat.unpin") : t("chat.pin")],
      ...(!m.ephemeral && m.kind !== "call" ? [["bookmark", "bookmark", m.bookmarked ? t("tools.unbookmark") : t("tools.bookmark")] as It] : []),
      ["select", "check", t("cmp.select")],
      ["info", "info", t("cmp.info")],
    ],
    [
      ...(!m.mine ? [["report", "flag", t("cmp.report"), true] as It] : []),
      ["deleteMe", "trash", t("chat.deleteMe"), true],
      ...(m.mine ? [["deleteAll", "trash", t("chat.deleteAll"), true] as It] : []),
    ],
  ];
  return (
    <div className="msg-menu-backdrop" onClick={onClose} onContextMenu={(e) => { e.preventDefault(); onClose(); }}>
      <div ref={ref} className="msg-menu" role="menu" aria-label={t("chat.actions")} style={pos} onClick={(e) => e.stopPropagation()} data-testid="msg-menu">
        <div className="msg-menu-reacts" role="group" aria-label={t("chat.react")}>
          {QUICK_REACTIONS.map((e) => <button key={e} type="button" onClick={() => { onReact(e); onClose(); }} aria-label={e} data-testid={`react-${e}`}>{e}</button>)}
        </div>
        {groups.filter((g) => g.length).map((g, gi) => (
          <div key={gi} className="msg-menu-group" role="group">
            {g.map(([a, icon, label, danger]) => (
              <button key={a} type="button" role="menuitem" className={danger ? "danger" : ""} onClick={() => { onAction(a); onClose(); }} data-testid={`menu-${a}`}><Icon name={icon} size={18} /> {label}</button>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

/** إعادة توجيه رسالة إلى حتى 5 محادثات */
export function ForwardModal({ messageIds, onClose, onDone }: { messageIds: string[]; onClose: () => void; onDone?: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const list = useAsync(() => api<{ items: Conv[] }>("/conversations"), []);
  const [sel, setSel] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    // عدة رسائل محددة: تُرسل بترتيبها الأصلي، واحدة تلو الأخرى
    try { for (const mid of messageIds) await api(`/messages/${mid}/forward`, { body: { conversationIds: sel } }); toast(t("chat.forwarded")); onDone?.(); onClose(); }
    catch (e) { toast(errorText(e, t)); } finally { setBusy(false); }
  };
  return (
    <Modal title={t("chat.forwardTo")} onClose={onClose}>
      {list.loading ? <Loading /> : (
        <div className="stack-1" style={{ maxHeight: "50vh", overflowY: "auto" }}>
          {list.data?.items.map((c) => {
            const on = sel.includes(c.id);
            return (
              <label key={c.id} className="row-2 card" style={{ padding: 8, cursor: "pointer" }}>
                <input type="checkbox" checked={on} disabled={!on && sel.length >= 5} onChange={() => setSel((s) => (on ? s.filter((x) => x !== c.id) : [...s, c.id]))} />
                <Avatar src={c.avatarUrl ?? c.members[0]?.avatarUrl} name={convName(c)} size={36} />
                <b className="ellipsis grow">{convName(c)}</b>
              </label>
            );
          })}
        </div>
      )}
      <button className="btn btn-primary" style={{ marginTop: 12, width: "100%" }} disabled={!sel.length || busy} onClick={go} data-testid="forward-send"><Icon name="forward" size={18} /> {t("chat.forward")} {sel.length > 0 && `(${sel.length})`}</button>
    </Modal>
  );
}

const DISAPPEAR: Array<[number, string]> = [[0, "dOff"], [3600, "dHour"], [86400, "dDay"], [604800, "dWeek"]];

/** إعدادات المحادثة الخاصة بي: الخلفية (معاينة قبل التطبيق)، نغمة المحادثة، والرسائل المؤقتة */
export function ChatSettings({ conv, onClose, onSaved, extra }: { conv: Msg; onClose: () => void; onSaved: () => void; extra?: React.ReactNode }) {
  const { t } = useI18n();
  const toast = useToast();
  const [bg, setBg] = useState<string | null>(conv.me?.background ?? null);
  const [photo, setPhoto] = useState<{ id: string; url: string } | null>(conv.me?.background?.startsWith("media:") && conv.me?.backgroundUrl ? { id: conv.me.background.slice(6), url: conv.me.backgroundUrl } : null);
  const [tone, setTone] = useState<MessageTone | null>(conv.me?.tone ?? null);
  const [busy, setBusy] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const prev = chatBgStyle(bg, photo && bg === `media:${photo.id}` ? photo.url : null);
  const pick = async (f?: File) => {
    if (!f || !f.type.startsWith("image/")) return;
    setBusy(true);
    try { const m = await uploadReady(f, { purpose: "message", private: "true" }); const url = m.urls.lg ?? m.urls.md ?? Object.values(m.urls)[0]; setPhoto({ id: m.id, url }); setBg(`media:${m.id}`); }
    catch (e) { toast(errorText(e, t)); } finally { setBusy(false); }
  };
  const save = async () => {
    setBusy(true);
    try { await api(`/conversations/${conv.id}/me`, { method: "PATCH", body: { background: bg, tone } }); toast(t("chat.bgSaved")); onSaved(); onClose(); }
    catch (e) { toast(errorText(e, t)); } finally { setBusy(false); }
  };
  const setDisappear = async (s: number) => {
    try { await api(`/conversations/${conv.id}`, { method: "PATCH", body: { disappearingSeconds: s } }); onSaved(); } catch (e) { toast(errorText(e, t)); }
  };
  const sw = (v: string | null, style: React.CSSProperties, label: string, cls = "") => (
    <button type="button" key={label} className={`bg-swatch ${cls} ${bg === v ? "on" : ""}`} style={style} onClick={() => setBg(v)} aria-label={label} aria-pressed={bg === v} data-testid={`bg-${v ?? "none"}`} />
  );
  return (
    <Modal title={t("chat.chatOptions")} onClose={onClose}>
      <div className="stack" data-testid="chat-settings">
        <section className="stack-1">
          <b>{t("chat.bg")}</b>
          <span className="xs muted">{t("chat.bgOnlyYou")}</span>
          <div className={`bg-preview ${prev.className}`} style={prev.style} data-testid="bg-preview" aria-label={t("chat.bgPreview")}>
            <div className="bubble theirs">{t("chat.bgPreview")}</div>
            <div className="bubble mine">WHSTO ✨</div>
          </div>
          <span className="xs muted">{t("chat.bgPresets")}</span>
          <div className="bg-grid">{sw(null, {}, t("chat.bgReset"), "none")}{Object.entries(BG_PRESETS).map(([k, s]) => sw(`preset:${k}`, s, k))}</div>
          <span className="xs muted">{t("chat.bgAnimated")}</span>
          <div className="bg-grid">{BG_ANIMS.map((k) => sw(`anim:${k}`, {}, k, `chat-anim-${k}`))}</div>
          <span className="xs muted">{t("chat.bgColors")}</span>
          <div className="bg-grid">{BG_COLORS.map((c) => sw(`color:${c}`, { background: c }, c))}</div>
          <span className="xs muted">{t("chat.bgGradients")}</span>
          <div className="bg-grid">{BG_GRADIENTS.map(([a, b]) => sw(`gradient:${a},${b}`, { background: `linear-gradient(160deg, ${a}, ${b})` }, `${a}-${b}`))}</div>
          <input ref={file} type="file" accept="image/*" hidden onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ""; }} />
          <div className="row">
            <button type="button" className="btn btn-sm" onClick={() => file.current?.click()} disabled={busy}><Icon name="image" size={16} /> {t("chat.bgPhoto")}</button>
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => setBg(null)}><Icon name="refresh" size={16} /> {t("chat.bgReset")}</button>
          </div>
        </section>
        <section className="stack-1">
          <b>{t("chat.chatTone")}</b>
          <div className="row">
            <select className="input grow" value={tone ?? ""} onChange={(e) => setTone((e.target.value || null) as MessageTone | null)} data-testid="chat-tone">
              <option value="">{t("chat.toneDefault")}</option>
              {MESSAGE_TONES.map((k) => <option key={k} value={k}>{t(`chat.tone_${k}`)}</option>)}
            </select>
            <button type="button" className="btn btn-sm" disabled={!tone || tone === "none"} onClick={() => tone && playSound(`msg-${tone}`)}><Icon name="play" size={14} /> {t("chat.previewTone")}</button>
          </div>
        </section>
        <section className="stack-1">
          <b>{t("chat.disappearing")}</b>
          <div className="row" style={{ flexWrap: "wrap" }}>
            {DISAPPEAR.map(([s, k]) => <button key={s} type="button" className={`chip ${(conv.disappearingSeconds ?? 0) === s ? "active" : ""}`} onClick={() => setDisappear(s)}>{t(`chat.${k}`)}</button>)}
          </div>
        </section>
        {extra}
        <button className="btn btn-primary" onClick={save} disabled={busy} data-testid="chat-settings-save">{t("chat.apply")}</button>
      </div>
    </Modal>
  );
}
