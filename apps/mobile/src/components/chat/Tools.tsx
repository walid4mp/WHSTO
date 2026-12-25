import { useState } from "react";
import { Pressable, Switch, TextInput, View } from "react-native";
import { fmtDate } from "@whsto/i18n";
import { api } from "../../lib/api";
import { errorText } from "../../lib/errors";
import { useI18n } from "../../lib/i18n";
import { uuid } from "../../lib/uuid";
import { confirmAction } from "../../lib/confirm";
import { C, FONT, R, S } from "../../lib/theme";
import { Button, Row, Sheet, Txt, useToast } from "../ui";
import { Icon } from "../Icon";
import { Choice, clock } from "./Ephemeral";

export type Poll = { question: string; options: Array<{ text: string; votes: number; voters?: string[] }>; multiple: boolean; anonymous: boolean; closesAt: string | null; closed: boolean; myVotes: number[]; totalVoters: number };
export type Scheduled = { id: string; conversationId: string; body: string; sendAt: string; status: "pending" | "sending" | "sent" | "failed" | "cancelled"; error: string | null };

function Card({ icon, title, hint, onPress, testID }: { icon: string; title: string; hint: string; onPress: () => void; testID: string }) {
  return (
    <Pressable testID={testID} accessibilityRole="button" onPress={onPress} style={{ flexDirection: "row", alignItems: "center", gap: S(1.5), padding: S(1.5), borderRadius: R.md, borderWidth: 1, borderColor: C.border, backgroundColor: C.surface2 }}>
      <Icon name={icon} size={20} color={C.text} />
      <View style={{ flex: 1, gap: 2 }}><Txt variant="bold">{title}</Txt><Txt variant="faint">{hint}</Txt></View>
    </Pressable>
  );
}

type ToolKey = "poll" | "schedule" | "list" | "notes" | "draft";
export function ToolsSheet({ pending, onPick, onClose, draftActive }: { pending: number; onPick: (k: ToolKey) => void; onClose: () => void; draftActive?: boolean }) {
  const { t } = useI18n();
  const go = (k: ToolKey) => { onClose(); onPick(k); };
  return (
    <Sheet title={t("tools.title")} onClose={onClose}>
      <View testID="tools-sheet" style={{ gap: S(1) }}>
        <Card testID="tool-poll" icon="poll" title={t("tools.poll")} hint={t("tools.pollHint")} onPress={() => go("poll")} />
        <Card testID="tool-schedule" icon="clock" title={t("tools.schedule")} hint={t("tools.scheduleHint")} onPress={() => go("schedule")} />
        {pending > 0 && <Card testID="tool-list" icon="inbox" title={t("tools.scheduled")} hint={t("tools.pendingN", { n: pending })} onPress={() => go("list")} />}
        <Card testID="tool-notes" icon="edit" title={t("tools.notes")} hint={t("tools.notesEmpty")} onPress={() => go("notes")} />
        <Card testID="tool-draft" icon="users" title={draftActive ? t("tools.draftJoin") : t("tools.draftStart")} hint={t("tools.draftHint")} onPress={() => go("draft")} />
      </View>
    </Sheet>
  );
}

const DURATIONS: Array<[number, string]> = [[0, "tools.noLimit"], [60, "tools.h1"], [1440, "tools.h24"], [10080, "tools.d7"]];

function useInput() {
  const { rtl } = useI18n();
  return { minHeight: 44, borderRadius: R.md, backgroundColor: C.surface2, color: C.text, paddingHorizontal: S(1.5), paddingVertical: S(1), fontFamily: FONT.regular, textAlign: (rtl ? "right" : "left") as "right" | "left" };
}

function SwitchRow({ label, value, onChange, testID }: { label: string; value: boolean; onChange: (v: boolean) => void; testID: string }) {
  return <Row gap={1}><Switch testID={testID} value={value} onValueChange={onChange} accessibilityLabel={label} /><Txt style={{ flex: 1 }}>{label}</Txt></Row>;
}

export function PollSheet({ conversationId, onClose, onSent }: { conversationId: string; onClose: () => void; onSent: (m: any) => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const input = useInput();
  const [q, setQ] = useState("");
  const [opts, setOpts] = useState(["", ""]);
  const [multiple, setMultiple] = useState(false);
  const [anonymous, setAnonymous] = useState(false);
  const [dur, setDur] = useState(0);
  const [busy, setBusy] = useState(false);
  const clean = opts.map((o) => o.trim()).filter(Boolean);
  const ok = !!q.trim() && clean.length >= 2 && new Set(clean.map((o) => o.toLowerCase())).size === clean.length;
  const send = async () => {
    setBusy(true);
    try {
      const r = await api<{ message: any }>(`/conversations/${conversationId}/poll`, { body: { question: q.trim(), options: clean, multiple, anonymous, ...(dur ? { durationMin: dur } : {}), clientId: uuid() } });
      onSent(r.message); onClose();
    } catch (e) { toast(errorText(e, t)); } finally { setBusy(false); }
  };
  return (
    <Sheet title={t("tools.poll")} onClose={onClose}>
      <View testID="poll-sheet" style={{ gap: S(1.25) }}>
        <TextInput testID="poll-question" maxLength={300} value={q} onChangeText={setQ} placeholder={t("tools.question")} placeholderTextColor={C.faint} accessibilityLabel={t("tools.question")} style={input} />
        {opts.map((o, i) => (
          <Row key={i} gap={0.75}>
            <TextInput testID="poll-option" maxLength={100} value={o} onChangeText={(v) => setOpts((x) => x.map((y, j) => (j === i ? v : y)))} placeholder={t("tools.option", { n: i + 1 })} placeholderTextColor={C.faint} accessibilityLabel={t("tools.option", { n: i + 1 })} style={[input, { flex: 1 }]} />
            {opts.length > 2 && <Pressable accessibilityRole="button" accessibilityLabel={t("common.delete")} onPress={() => setOpts((x) => x.filter((_, j) => j !== i))} hitSlop={8}><Icon name="x" size={18} color={C.muted} /></Pressable>}
          </Row>
        ))}
        {opts.length < 12 && <Button testID="poll-add-option" small kind="secondary" icon="plus" title={t("tools.addOption")} onPress={() => setOpts((x) => [...x, ""])} />}
        <SwitchRow testID="poll-multiple" label={t("tools.multiple")} value={multiple} onChange={setMultiple} />
        <SwitchRow testID="poll-anonymous" label={t("tools.anonymous")} value={anonymous} onChange={setAnonymous} />
        <Choice testID="poll-duration" label={t("tools.duration")} value={dur} items={DURATIONS.map(([v, k]) => [v, t(k)] as [number, string])} onChange={setDur} />
        <Button testID="poll-create" title={t("tools.create")} loading={busy} disabled={!ok || busy} onPress={() => void send()} />
      </View>
    </Sheet>
  );
}

export function PollBubble({ m, mine, now, names, onPoll }: { m: { id: string; poll?: Poll | null }; mine: boolean; now: number; names: (id: string) => string; onPoll: (p: Poll) => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [who, setWho] = useState(false);
  const p = m.poll;
  const sub = mine ? "#E8E0FF" : C.muted;
  if (!p) return <Txt variant="muted">{t("messages.deleted")}</Txt>;
  const closed = p.closed || (!!p.closesAt && new Date(p.closesAt).getTime() <= now);
  const max = Math.max(1, ...p.options.map((o) => o.votes));
  const total = p.options.reduce((s, o) => s + o.votes, 0);
  const vote = async (next: number[]) => {
    setBusy(true);
    try { const r = await api<{ poll: Poll }>(`/messages/${m.id}/vote`, { body: { options: next } }); onPoll(r.poll); }
    catch (e) { toast(errorText(e, t)); } finally { setBusy(false); }
  };
  const pick = (i: number) => {
    if (closed || busy) return;
    const has = p.myVotes.includes(i);
    void vote(p.multiple ? (has ? p.myVotes.filter((x) => x !== i) : [...p.myVotes, i]) : has ? [] : [i]);
  };
  const close = async () => {
    if (!(await confirmAction(t("tools.close"), t("tools.closeConfirm"), t("tools.close"), t("common.cancel")))) return;
    try { const r = await api<{ poll: Poll }>(`/messages/${m.id}/poll/close`, { method: "POST" }); onPoll(r.poll); } catch (e) { toast(errorText(e, t)); }
  };
  const meta = [p.multiple && t("tools.multiLabel"), p.anonymous && t("tools.anonLabel"), closed ? t("tools.closed") : p.closesAt ? t("tools.closesIn", { t: clock(new Date(p.closesAt).getTime() - now) }) : null].filter(Boolean).join(" · ");
  return (
    <View testID="poll-bubble" style={{ width: 250, gap: S(0.75) }}>
      <Row gap={0.5}><Icon name="poll" size={16} color={mine ? "#fff" : C.text} /><Txt variant="bold" style={[{ flex: 1 }, mine ? { color: "#fff" } : null]}>{p.question}</Txt></Row>
      {!!meta && <Txt variant="faint" style={{ color: sub }}>{meta}</Txt>}
      {p.options.map((o, i) => {
        const on = p.myVotes.includes(i);
        const pct = total ? Math.round((o.votes / total) * 100) : 0;
        return (
          <Pressable key={i} testID="poll-opt" disabled={closed || busy} onPress={() => pick(i)} accessibilityRole={p.multiple ? "checkbox" : "radio"} accessibilityState={{ checked: on, disabled: closed || busy }} aria-checked={on} aria-disabled={closed || busy}
            style={{ overflow: "hidden", borderRadius: 10, borderWidth: on ? 2 : 1, borderColor: on ? C.gold : "rgba(255,255,255,0.18)", paddingHorizontal: S(1.25), paddingVertical: S(1) }}>
            <View pointerEvents="none" style={{ position: "absolute", top: 0, bottom: 0, start: 0, width: `${(o.votes / max) * 100}%`, backgroundColor: "rgba(229,178,58,0.22)" }} />
            <Row style={{ justifyContent: "space-between" }} gap={1}>
              <Txt style={[{ flex: 1 }, mine ? { color: "#fff" } : null]}>{on ? "✓ " : ""}{o.text}</Txt>
              <Txt testID="poll-count" variant="small" style={{ color: sub }}>{o.votes} · {pct}%</Txt>
            </Row>
          </Pressable>
        );
      })}
      <Row style={{ justifyContent: "space-between", flexWrap: "wrap" }} gap={1}>
        <Txt testID="poll-total" variant="faint" style={{ color: sub }}>{t("tools.voters", { n: p.totalVoters })}</Txt>
        <Row gap={0.75}>
          {!p.anonymous && p.totalVoters > 0 && <Button small kind="secondary" title={t("tools.whoVoted")} onPress={() => setWho(true)} />}
          {mine && !closed && <Button testID="poll-close" small kind="secondary" title={t("tools.close")} onPress={() => void close()} />}
        </Row>
      </Row>
      {who && <Sheet title={t("tools.whoVoted")} onClose={() => setWho(false)}>
        <View testID="poll-voters" style={{ gap: S(1.25) }}>{p.options.map((o, i) => <View key={i}><Txt variant="bold">{o.text} ({o.votes})</Txt><Txt variant="muted">{(o.voters ?? []).map(names).join("، ") || "—"}</Txt></View>)}</View>
      </Sheet>}
    </View>
  );
}

function computeWhen(kind: string, day: number, hhmm: string): Date | null {
  const n = new Date();
  if (kind === "m30") return new Date(n.getTime() + 30 * 60_000);
  if (kind === "h1") return new Date(n.getTime() + 3600_000);
  if (kind === "h3") return new Date(n.getTime() + 3 * 3600_000);
  const at = (d: number, h: number, m: number) => { const x = new Date(n); x.setDate(x.getDate() + d); x.setHours(h, m, 0, 0); return x; };
  if (kind === "tonight") { const x = at(0, 20, 0); return x.getTime() > n.getTime() + 60_000 ? x : at(1, 20, 0); }
  if (kind === "tomorrow") return at(1, 9, 0);
  const mm = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!mm || +mm[1] > 23 || +mm[2] > 59) return null;
  return at(day, +mm[1], +mm[2]);
}

export function ScheduleSheet({ conversationId, initial, edit, onClose, onSaved }: { conversationId: string; initial?: string; edit?: Scheduled; onClose: () => void; onSaved: (s: Scheduled) => void }) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const input = useInput();
  const [body, setBody] = useState(edit?.body ?? initial ?? "");
  const [kind, setKind] = useState(edit ? "custom" : "h1");
  const [day, setDay] = useState(0);
  const [hhmm, setHhmm] = useState(() => { const d = edit ? new Date(edit.sendAt) : new Date(Date.now() + 2 * 3600_000); return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; });
  const [busy, setBusy] = useState(false);
  const when = computeWhen(kind, day, hhmm);
  const err = !when ? t("tools.invalidTime") : when.getTime() < Date.now() + 60_000 ? t("tools.tooSoon") : null;
  const save = async () => {
    if (!when || err) return;
    setBusy(true);
    try {
      const r = edit
        ? await api<{ item: Scheduled }>(`/scheduled/${edit.id}`, { method: "PATCH", body: { body: body.trim(), sendAt: when.toISOString() } })
        : await api<{ item: Scheduled }>(`/conversations/${conversationId}/scheduled`, { body: { body: body.trim(), sendAt: when.toISOString() } });
      toast(t("tools.saved")); onSaved(r.item); onClose();
    } catch (e) { toast(errorText(e, t)); } finally { setBusy(false); }
  };
  return (
    <Sheet title={edit ? t("tools.edit") : t("tools.schedule")} onClose={onClose}>
      <View testID="sched-sheet" style={{ gap: S(1.25) }}>
        <TextInput testID="sched-body" multiline maxLength={4000} value={body} onChangeText={setBody} placeholder={t("tools.message")} placeholderTextColor={C.faint} accessibilityLabel={t("tools.message")} style={[input, { minHeight: 80, textAlignVertical: "top" }]} />
        <Choice testID="sched-when" label={t("tools.when")} value={kind} items={[["m30", t("tools.m30")], ["h1", t("tools.inH1")], ["h3", t("tools.h3")], ["tonight", t("tools.tonight")], ["tomorrow", t("tools.tomorrow")], ["custom", t("tools.customTime")]]} onChange={setKind} />
        {kind === "custom" && <>
          <Choice testID="sched-day" label="" value={day} items={[[0, t("tools.today")], [1, t("tools.tmrw")], [2, t("tools.after2")]]} onChange={setDay} />
          <TextInput testID="sched-time" keyboardType="numbers-and-punctuation" value={hhmm} onChangeText={setHhmm} placeholder="20:30" placeholderTextColor={C.faint} accessibilityLabel={t("tools.time")} style={[input, { textAlign: "left" }]} />
        </>}
        {err ? <Txt testID="sched-error" accessibilityRole="alert" style={{ color: C.danger }}>{err}</Txt>
          : when && <Row gap={0.5}><Icon name="clock" size={14} color={C.muted} /><Txt testID="sched-preview" variant="muted">{t("tools.scheduledFor", { t: fmtDate(when, locale) })}</Txt></Row>}
        <Txt variant="faint">{t("tools.delayNote")}</Txt>
        <Button testID="sched-save" title={t("tools.scheduleBtn")} loading={busy} disabled={!body.trim() || !!err || busy} onPress={() => void save()} />
      </View>
    </Sheet>
  );
}

export function ScheduledListSheet({ items, onClose, onChange, onEdit }: { items: Scheduled[]; onClose: () => void; onChange: () => void; onEdit: (s: Scheduled) => void }) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const reason = (c: string | null) => { const k = `errors.${c}`; const v = t(k); return v !== k ? v : t("common.error"); };
  const act = async (fn: () => Promise<unknown>) => { try { await fn(); } catch (e) { toast(errorText(e, t)); } onChange(); };
  const cancel = async (s: Scheduled) => {
    if (await confirmAction(t("tools.cancel"), t("tools.cancelConfirm"), t("tools.cancel"), t("common.back"))) void act(() => api(`/scheduled/${s.id}`, { method: "DELETE" }));
  };
  return (
    <Sheet title={t("tools.scheduled")} onClose={onClose}>
      <View testID="sched-list" style={{ gap: S(1.25) }}>
        {!items.length && <Txt variant="muted">{t("tools.empty")}</Txt>}
        {items.map((s) => (
          <View key={s.id} testID="sched-item" style={{ gap: S(0.75), padding: S(1.5), borderRadius: R.md, backgroundColor: C.surface2 }}>
            <Txt>{s.body}</Txt>
            <Txt testID="sched-status" variant="small" style={{ color: s.status === "failed" ? C.danger : C.muted }}>{s.status === "failed" ? `${t("tools.failed")}: ${reason(s.error)}` : t("tools.scheduledFor", { t: fmtDate(s.sendAt, locale) })}</Txt>
            <Row gap={0.75} style={{ flexWrap: "wrap" }}>
              <Button testID="sched-send-now" small title={t("tools.sendNow")} onPress={() => void act(() => api(`/scheduled/${s.id}/send`, { method: "POST" }))} />
              <Button testID="sched-edit" small kind="secondary" title={t("tools.edit")} onPress={() => { onClose(); onEdit(s); }} />
              <Button testID="sched-cancel" small kind="danger" title={t("tools.cancel")} onPress={() => void cancel(s)} />
            </Row>
          </View>
        ))}
      </View>
    </Sheet>
  );
}

/** سطر حالة الطرف الآخر في رأس المحادثة */
export function statusLine(t: (k: string) => string, u?: { status?: { mode: "busy" | "dnd" | "calls" | null; text: string | null } }) {
  const st = u?.status;
  if (!st) return "";
  return [st.mode === "dnd" ? `⛔ ${t("tools.dnd")}` : st.mode === "busy" ? `🟠 ${t("tools.busy")}` : st.mode === "calls" ? `📞 ${t("tools.calls")}` : "", st.text ?? ""].filter(Boolean).join(" · ");
}
