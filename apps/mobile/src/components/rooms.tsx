import { useState } from "react";
import { Switch, View } from "react-native";
import { api } from "../lib/api";
import { errorText } from "../lib/errors";
import { useI18n } from "../lib/i18n";
import { C, S } from "../lib/theme";
import { Button, Chip, Field, Notice, Row, Sheet, Txt } from "./ui";

export type Card = { id: string; username: string; displayName: string; avatarUrl: string | null; verifiedType: string | null };
export type Member = Card & { role: "host" | "moderator" | "member"; seat: number | null; handRaisedAt: string | null; mutedByMod: boolean };
export type RoomT = { id: string; title: string; topic: string | null; isPrivate: boolean; status: "open" | "closed"; seatCount: number; seatMode: "request" | "free"; hostId: string; host: Card | null; present: number; closedReason: string | null };
export type RoomGame = { id: string; game: string; status: string; players: (Card & { seat: number })[] };
export type Snap = { room: RoomT; members: Member[]; games: RoomGame[] };
export type RoomMe = { role: string | null; seat: number | null; handRaised: boolean; mutedByMod: boolean; present: boolean; canModerate: boolean; isHost: boolean; isAdmin: boolean };
export type RoomDetail = Snap & { me: RoomMe | null };

/** نفس التفاعلات المسموحة في الخادم (ROOM_REACTIONS) */
export const REACTIONS = ["👏", "❤️", "😂", "🔥", "😮", "👍", "🎉", "💯"];
export const ROOM_GAMES = ["chess", "domino", "ludo", "tictactoe", "connect4"];
const SEAT_COUNTS = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];

type Form = { title: string; topic: string; isPrivate: boolean; seatCount: number; seatMode: "request" | "free" };

/**
 * نموذج الغرفة: إنشاء غرفة جديدة، أو تعديل إعدادات غرفة قائمة (للمشرفين).
 * عند الإنشاء: إن كانت للمستخدم غرفة مفتوحة يعيد الخادم room_already_open مع معرّفها فننتقل إليها.
 */
export function RoomForm({ room, onClose, onDone, onBanned }: { room?: RoomT; onClose: () => void; onDone: (roomId: string) => void; onBanned?: () => void }) {
  const { t } = useI18n();
  const [f, setF] = useState<Form>({ title: room?.title ?? "", topic: room?.topic ?? "", isPrivate: room?.isPrivate ?? false, seatCount: room?.seatCount ?? 8, seatMode: room?.seatMode ?? "request" });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof Form>(k: K) => (v: Form[K]) => setF((x) => ({ ...x, [k]: v }));
  const submit = async () => {
    if (!f.title.trim()) return setErr(t("common.required"));
    setBusy(true); setErr(null);
    try {
      if (room) {
        await api(`/rooms/${room.id}`, { method: "PATCH", body: { title: f.title.trim(), topic: f.topic.trim() || null, isPrivate: f.isPrivate, seatCount: f.seatCount, seatMode: f.seatMode } });
        onDone(room.id);
      } else {
        const r = await api<{ room: RoomT }>("/rooms", { body: { title: f.title.trim(), topic: f.topic.trim() || undefined, isPrivate: f.isPrivate, seatCount: f.seatCount, seatMode: f.seatMode } });
        onDone(r.room.id);
      }
    } catch (x) {
      const d = x as { code?: string; details?: { roomId?: string } };
      if (!room && d.code === "room_already_open" && d.details?.roomId) return onDone(d.details.roomId);
      setErr(errorText(x, t));
    } finally { setBusy(false); }
  };
  return (
    <Sheet title={room ? t("rooms.settings") : t("rooms.create")} onClose={onClose}>
      <Field label={t("rooms.titleField")} value={f.title} onChangeText={set("title")} maxLength={120} autoFocus={!room} />
      <Field label={t("rooms.topic")} value={f.topic} onChangeText={set("topic")} maxLength={300} />
      <Txt variant="label">{t("rooms.seats")}</Txt>
      <Row gap={0.75} style={{ flexWrap: "wrap" }}>{SEAT_COUNTS.map((n) => <Chip key={n} label={String(n)} active={f.seatCount === n} onPress={() => set("seatCount")(n)} />)}</Row>
      <Txt variant="label">{t("rooms.seatMode")}</Txt>
      <Row gap={0.75} style={{ flexWrap: "wrap" }}>
        <Chip label={t("rooms.modeRequest")} icon="hand" active={f.seatMode === "request"} onPress={() => set("seatMode")("request")} />
        <Chip label={t("rooms.modeFree")} icon="mic" active={f.seatMode === "free"} onPress={() => set("seatMode")("free")} />
      </Row>
      <Row style={{ justifyContent: "space-between" }}>
        <Txt>{t("rooms.private")}</Txt>
        <Switch value={f.isPrivate} onValueChange={set("isPrivate")} trackColor={{ true: C.purple, false: C.surface2 }} thumbColor={C.text} accessibilityLabel={t("rooms.private")} />
      </Row>
      {err && <Notice text={err} />}
      <Button title={room ? t("common.save") : t("common.create")} loading={busy} disabled={busy} onPress={submit} full />
      {room && onBanned && <View><Button title={t("rooms.banned")} kind="secondary" onPress={onBanned} full /></View>}
      <View style={{ height: S(1) }} />
    </Sheet>
  );
}
