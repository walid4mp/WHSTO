/**
 * اشتراك مشترك لحالات الصور الشخصية: كل اتصال يرسل قائمة واحدة بالمعرّفات المعروضة على شاشته
 * (avatars:watch، تستبدل القائمة السابقة، حتى 500)، لا اشتراك لكل صورة.
 * عند أي تغيّر (اتصال، قصة جديدة أو منتهية أو مشاهدة، بدء بث أو انتهاؤه، صعود إلى منصة غرفة) يُعلَّم المستخدم «متغيراً»،
 * وتُرسل التحديثات مجمّعة كل FLUSH_MS لكل مشاهد على حدة (avatars:update) بعد إعادة الحساب في الخادم بحسب صلاحياته.
 * بعد إعادة الاتصال يعيد العميل إرسال قائمته فيستلم لقطة كاملة (مزامنة بعد انقطاع الشبكة).
 */
import type { Socket } from "socket.io";
import { sql } from "drizzle-orm";
import { db } from "../db/index.js";
import { onPresence, onSocket } from "./realtime.js";
import { avatarStatuses, MAX_STATUS_IDS } from "./avatarStatus.js";

const FLUSH_MS = 300;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const watchers = new Map<string, Set<Socket>>();
/** المتغيرون: null = لكل المشاهدين، وإلا لمشاهدين محددين (مثل مشاهدة قصة: تتغير الحلقة لمن شاهدها فقط) */
const dirty = new Map<string, Set<string> | null>();
let timer: ReturnType<typeof setTimeout> | null = null;

function unwatchAll(s: Socket) {
  for (const id of (s.data.watch as Set<string> | undefined) ?? []) {
    const set = watchers.get(id);
    set?.delete(s);
    if (set && !set.size) watchers.delete(id);
  }
}

export function notifyAvatar(userId: string, onlyViewers?: string[]) {
  if (!watchers.has(userId)) return;
  const cur = dirty.get(userId);
  if (cur === null) { /* الجميع أصلاً */ } else if (!onlyViewers) dirty.set(userId, null);
  else dirty.set(userId, new Set([...(cur ?? []), ...onlyViewers]));
  if (!timer) { timer = setTimeout(() => { timer = null; void flush().catch(() => {}); }, FLUSH_MS); timer.unref?.(); }
}

async function flush() {
  const batch = [...dirty.entries()];
  dirty.clear();
  // مشاهد ← (اتصال ← معرّفات متغيرة)
  const byViewer = new Map<string, Map<Socket, string[]>>();
  for (const [target, only] of batch) {
    for (const s of watchers.get(target) ?? []) {
      const viewer = s.data.userId as string;
      if (only && !only.has(viewer)) continue;
      const m = byViewer.get(viewer) ?? new Map<Socket, string[]>();
      m.set(s, [...(m.get(s) ?? []), target]);
      byViewer.set(viewer, m);
    }
  }
  await Promise.all([...byViewer.entries()].map(async ([viewer, socks]) => {
    const all = [...new Set([...socks.values()].flat())];
    const st = await avatarStatuses(viewer, all);
    for (const [s, ids] of socks) s.emit("avatars:update", { items: ids.map((id) => st.get(id)).filter(Boolean) });
  }));
}

/** متحدثو الغرف الصوتية: من صعد أو نزل أو أُغلقت غرفته تتغير حلقة «مباشر» لديه */
const roomSpeakers = new Map<string, Set<string>>();
export async function syncRoomSpeakers(roomId: string) {
  const rows = (await db.execute(sql`SELECT m.user_id AS id FROM voice_room_members m JOIN voice_rooms r ON r.id = m.room_id AND r.status = 'open'
    WHERE m.room_id = ${roomId} AND m.joined_at IS NOT NULL AND m.left_at IS NULL AND (m.seat IS NOT NULL OR r.host_id = m.user_id)`)).rows;
  const now = new Set(rows.map((r) => r.id as string));
  const before = roomSpeakers.get(roomId) ?? new Set<string>();
  for (const id of new Set([...now, ...before])) if (now.has(id) !== before.has(id)) notifyAvatar(id);
  if (now.size) roomSpeakers.set(roomId, now); else roomSpeakers.delete(roomId);
}

/** القصص المنتهية تُزال حلقتها دون انتظار تحديث الصفحة */
let lastSweep = new Date();
async function sweepExpiredStories() {
  const now = new Date();
  const rows = (await db.execute(sql`SELECT DISTINCT author_id AS id FROM stories WHERE expires_at > ${lastSweep} AND expires_at <= ${now}`)).rows;
  lastSweep = now;
  for (const r of rows) notifyAvatar(r.id as string);
}

let started = false;
export function initAvatarWatch() {
  if (started) return;
  started = true;
  onSocket((socket) => {
    socket.data.watch = new Set<string>();
    socket.on("avatars:watch", async (p: { ids?: unknown }, ack?: (r: unknown) => void) => {
      const ids = Array.isArray(p?.ids) ? [...new Set(p.ids.filter((x): x is string => typeof x === "string" && UUID.test(x)))].slice(0, MAX_STATUS_IDS) : [];
      const prev = socket.data.watch as Set<string>;
      const next = new Set(ids);
      for (const id of prev) if (!next.has(id)) { const set = watchers.get(id); set?.delete(socket); if (set && !set.size) watchers.delete(id); }
      for (const id of next) { const set = watchers.get(id) ?? new Set<Socket>(); set.add(socket); watchers.set(id, set); }
      socket.data.watch = next;
      if (typeof ack !== "function") return;
      try {
        const st = await avatarStatuses(socket.data.userId as string, ids);
        ack({ items: ids.map((id) => st.get(id)) });
      } catch { ack({ items: [] }); }
    });
    socket.on("disconnect", () => unwatchAll(socket));
  });
  onPresence((uid) => notifyAvatar(uid));
  const t = setInterval(() => { void sweepExpiredStories().catch(() => {}); }, 60_000);
  t.unref?.();
}
