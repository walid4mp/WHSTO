import { useEffect, useRef, useState } from "react";
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, TextInput, View, type ScrollViewInstance } from "react-native";
import { router } from "expo-router";
import * as Clipboard from "expo-clipboard";
import { timeAgo } from "@whsto/i18n";
import { api } from "../lib/api";
import { errorText } from "../lib/errors";
import { useI18n } from "../lib/i18n";
import { useAsync } from "../lib/useAsync";
import { confirmAction } from "../lib/confirm";
import { C, F, FONT, R, S } from "../lib/theme";
import { Button, Card, Chip, Empty, ErrorState, Field, Gradient, Header, IconButton, Loading, Notice, Row, Screen, Sheet, Tabs, Txt, useToast } from "../components/ui";
import { Icon } from "../components/Icon";
import { useComposerInset } from "../lib/keyboard";

type Msg = { role: "user" | "assistant"; content: string };
type Conv = { id: string; title: string; updatedAt: string };

/** المساعد الذكي (نفس صفحة /ai في الويب): محادثة محفوظة على الخادم واستوديو أدوات الكتابة */
export default function Ai() {
  const { t } = useI18n();
  const status = useAsync(() => api<{ configured: boolean }>("/ai/status"), []);
  const [tab, setTab] = useState<"chat" | "studio">("chat");
  return (
    <Screen>
      <Header title={t("ai.title")} onBack={() => router.back()} />
      {status.error ? <ErrorState error={status.error} onRetry={status.reload} /> : status.loading ? <Loading /> : !status.data?.configured ? <Empty icon="spark" title={t("ai.notConfigured")} /> : (
        <View style={{ flex: 1 }}>
          <Tabs value={tab} onChange={setTab} items={[{ key: "chat", label: t("ai.title"), icon: "chat" }, { key: "studio", label: t("ai.studio"), icon: "spark" }]} />
          {tab === "chat" ? <Chat /> : <Studio />}
        </View>
      )}
    </Screen>
  );
}

function Chat() {
  const { t } = useI18n();
  const toast = useToast();
  const [cid, setCid] = useState<string | null>(null);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [history, setHistory] = useState(false);
  const list = useRef<ScrollViewInstance>(null);
  useEffect(() => { const h = setTimeout(() => list.current?.scrollToEnd({ animated: true }), 60); return () => clearTimeout(h); }, [msgs.length, busy]);
  const send = async () => {
    const m = text.trim();
    if (!m || busy) return;
    setText(""); setErr(null); setBusy(true);
    setMsgs((x) => [...x, { role: "user", content: m }]);
    try {
      const r = await api<{ conversationId: string; reply: string }>("/ai/chat", { body: { message: m, conversationId: cid ?? undefined } });
      setMsgs((x) => [...x, { role: "assistant", content: r.reply }]);
      if (!cid) setCid(r.conversationId);
    } catch (x) { setErr(errorText(x, t)); setMsgs((x) => x.slice(0, -1)); setText(m); } finally { setBusy(false); }
  };
  const open = async (id: string) => {
    setHistory(false); setErr(null);
    try { const r = await api<{ conversation: { id: string; messages: Msg[] } }>(`/ai/conversations/${id}`); setCid(id); setMsgs(r.conversation.messages); } catch (x) { toast(errorText(x, t)); }
  };
  const fresh = () => { setCid(null); setMsgs([]); setErr(null); };
  const bottomInset = useComposerInset();
  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
      <Row style={{ paddingHorizontal: S(2), justifyContent: "space-between" }}>
        <Button small kind="ghost" icon="plus" title={t("ai.newChat")} onPress={fresh} />
        <Button small kind="secondary" icon="layers" title={t("ai.history")} onPress={() => setHistory(true)} />
      </Row>
      <ScrollView ref={list} style={{ flex: 1 }} contentContainerStyle={{ padding: S(2), gap: S(1), flexGrow: 1 }} keyboardShouldPersistTaps="handled">
        {msgs.length === 0 && !busy && <Empty icon="spark" title={t("ai.placeholder")} sub={t("ai.disclaimer")} />}
        {msgs.map((m, i) => <Bubble key={i} m={m} />)}
        {busy && <Bubble m={{ role: "assistant", content: "…" }} />}
      </ScrollView>
      {err && <View style={{ paddingHorizontal: S(2), paddingBottom: S(1) }}><Notice text={err} /></View>}
      <Row style={{ paddingHorizontal: S(2), paddingBottom: S(1.5) + bottomInset, alignItems: "flex-end" }}>
        <View style={{ flex: 1 }}>
          <TextInput value={text} onChangeText={setText} placeholder={t("ai.placeholder")} placeholderTextColor={C.faint} multiline maxLength={8000} accessibilityLabel={t("ai.placeholder")}
            style={{ minHeight: 48, maxHeight: 140, borderRadius: R.lg, borderWidth: 1, borderColor: C.border, backgroundColor: C.surface, color: C.text, fontFamily: FONT.regular, fontSize: F.md, paddingHorizontal: S(1.5), paddingVertical: 12, textAlignVertical: "top" }} />
        </View>
        <IconButton name="send" label={t("common.send")} onPress={send} disabled={busy || !text.trim()} filled />
      </Row>
      {history && <History current={cid} onOpen={open} onClose={() => setHistory(false)} onDeleted={(id) => { if (id === cid) fresh(); }} />}
    </KeyboardAvoidingView>
  );
}

function Bubble({ m }: { m: Msg }) {
  const mine = m.role === "user";
  const body = <Txt selectable style={{ color: mine ? "#fff" : C.text }}>{m.content}</Txt>;
  const shape = { maxWidth: "86%" as const, borderRadius: R.lg, paddingHorizontal: S(1.5), paddingVertical: S(1) };
  return mine
    ? <Gradient style={[shape, { alignSelf: "flex-end" }]}>{body}</Gradient>
    : <View style={[shape, { alignSelf: "flex-start", backgroundColor: C.surface2, borderWidth: 1, borderColor: C.border }]}>{body}</View>;
}

function History({ current, onOpen, onClose, onDeleted }: { current: string | null; onOpen: (id: string) => void; onClose: () => void; onDeleted: (id: string) => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const s = useAsync(() => api<{ items: Conv[] }>("/ai/conversations"), []);
  const del = async (id: string) => {
    if (!(await confirmAction(t("common.delete"), "", t("common.delete"), t("common.cancel")))) return;
    try { await api(`/ai/conversations/${id}`, { method: "DELETE" }); onDeleted(id); s.reload(); } catch (x) { toast(errorText(x, t)); }
  };
  return (
    <Sheet title={t("ai.history")} onClose={onClose}>
      {s.error ? <ErrorState error={s.error} onRetry={s.reload} /> : s.loading ? <Loading /> : (s.data?.items.length ?? 0) === 0 ? <Empty icon="chat" title={t("common.empty")} /> : s.data!.items.map((c) => (
        <Row key={c.id} style={{ borderRadius: R.md, backgroundColor: c.id === current ? C.purpleSoft : C.surface2, paddingStart: S(1.5) }}>
          <Pressable onPress={() => onOpen(c.id)} accessibilityRole="button" style={{ flex: 1, paddingVertical: S(1.25) }}>
            <Txt variant="bold" numberOfLines={1}>{c.title || "…"}</Txt>
            <Txt variant="faint">{timeAgo(c.updatedAt, t)}</Txt>
          </Pressable>
          <IconButton name="trash" size={18} label={t("common.delete")} onPress={() => del(c.id)} color={C.danger} />
        </Row>
      ))}
    </Sheet>
  );
}

const TOOLS = ["caption", "hashtags", "translate", "writing"] as const;
const OPTIONS: Record<string, string[]> = { caption: ["casual", "professional", "funny", "inspiring", "romantic"], translate: ["ar", "en", "fr", "es", "de", "tr"], writing: ["improve", "shorten", "expand", "formal", "friendly", "fix_grammar"] };

function Studio() {
  const { t } = useI18n();
  const toast = useToast();
  const [tool, setTool] = useState<(typeof TOOLS)[number]>("caption");
  const [input, setInput] = useState("");
  const [opt, setOpt] = useState(OPTIONS.caption[0]);
  const [out, setOut] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const pick = (k: (typeof TOOLS)[number]) => { setTool(k); setOpt(OPTIONS[k]?.[0] ?? ""); setOut(null); setErr(null); };
  const run = async () => {
    if (input.trim().length < 3) return setErr(t("errors.validation_error"));
    setBusy(true); setErr(null); setOut(null);
    try {
      if (tool === "caption") setOut((await api<{ caption: string }>("/ai/caption", { body: { description: input, tone: opt } })).caption);
      if (tool === "hashtags") setOut((await api<{ hashtags: string[] }>("/ai/hashtags", { body: { text: input } })).hashtags.join(" "));
      if (tool === "translate") setOut((await api<{ translation: string }>("/ai/translate", { body: { text: input, target: opt } })).translation);
      if (tool === "writing") setOut((await api<{ text: string }>("/ai/writing", { body: { text: input, instruction: opt } })).text);
    } catch (x) { setErr(errorText(x, t)); } finally { setBusy(false); }
  };
  const copy = async () => { if (out === null) return; await Clipboard.setStringAsync(out); toast(t("common.copied")); };
  const bottomInset = useComposerInset();
  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1 }}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: S(2), paddingTop: 0, paddingBottom: S(2) + bottomInset, gap: S(1.5) }}>
        <Row gap={1} style={{ flexWrap: "wrap" }}>{TOOLS.map((k) => <Chip key={k} label={t(`ai.${k}`)} active={tool === k} onPress={() => pick(k)} />)}</Row>
        <Field label={t("ai.input")} value={input} onChangeText={setInput} multiline maxLength={5000} />
        {OPTIONS[tool] && <Row gap={1} style={{ flexWrap: "wrap" }}>{OPTIONS[tool].map((o) => <Chip key={o} label={t(`ai.opts.${o}`)} active={opt === o} onPress={() => setOpt(o)} />)}</Row>}
        {err && <Notice text={err} />}
        <Button title={t("ai.generate")} icon="spark" loading={busy} onPress={run} />
        {out !== null && (
          <Card style={{ gap: S(1) }}>
            <Txt selectable>{out}</Txt>
            <Button small kind="ghost" icon="check" title={t("common.copy")} onPress={copy} style={{ alignSelf: "flex-start" }} />
          </Card>
        )}
        <Row gap={0.75} style={{ alignItems: "flex-start" }}><Icon name="info" size={14} color={C.faint} /><Txt variant="faint" style={{ flex: 1 }}>{t("ai.unavailable")}</Txt></Row>
        <Txt variant="faint">{t("ai.disclaimer")}</Txt>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
