/**
 * غرف اللعب الدائمة: الإعدادات، الصلاحيات، الحضور اللحظي، الطابور، بدء المباريات المتتالية وتدوير اللاعبين.
 * الغرفة لا تُحذف بانتهاء المباراة؛ تبقى حتى يغلقها مالكها. كل الصلاحيات تُحسب على الخادم.
 */
import { QUIZ_DIFFICULTIES } from "./quiz.js";
import { DEFAULT_TIME_CONTROL, TIME_CONTROLS } from "./chess.js";
import { randomInt } from "node:crypto";
import { z } from "zod";
import { and, asc, desc, eq, inArray, or, sql } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { badRequest, conflict, forbidden, notFound } from "./errors.js";
import { emitToRoom, emitToUser, getIo, isOnline } from "./realtime.js";
import { userCard } from "./social.js";
import { notify } from "./notify.js";
import { awardAchievement } from "./achievements.js";
import { metaFor, seatRange, type GameMode } from "./game-engines.js";
import { AI_LEVELS } from "./game-ai.js";
import { broadcastMatch, createMatch, loadMatch, logEvent, matchView, onMatchFinished, type Loaded, type SeatSpec } from "./match.js";

const R = schema.gameRooms, M = schema.gameRoomMembers, Q = schema.gameRoomQueue, GS = schema.gameSessions, U = schema.users;
export type Room = typeof R.$inferSelect;
export type Member = typeof M.$inferSelect;

// ───────────────────────── الإعدادات ─────────────────────────
export const ROTATIONS = ["seniority", "winner_stays", "loser_spectates", "rotate_all", "manual"] as const;
export const zRoomSettings = z.object({
  mode: z.enum(["1v1", "2v2", "ffa"]),
  seats: z.number().int().min(1).max(8),
  /** نظام التدوير بعد كل مباراة */
  rotation: z.enum(ROTATIONS),
  allowPartners: z.boolean(),
  queueJoin: z.enum(["single", "pair", "both"]),
  /** بدء المباراة التالية تلقائياً عند اكتمال اللاعبين (بعد عد تنازلي) */
  autoStart: z.boolean(),
  joinPolicy: z.enum(["open", "request", "invite"]),
  spectators: z.enum(["everyone", "members", "off"]),
  maxSpectators: z.number().int().min(0).max(500),
  chat: z.enum(["everyone", "players_during_match", "off"]),
  voice: z.enum(["off", "approval", "open", "friends"]),
  spectatorsCanSpeak: z.boolean(),
  gifts: z.boolean(),
  effects: z.boolean(),
  aiFill: z.boolean(),
  aiLevel: z.enum(AI_LEVELS),
  aiMax: z.number().int().min(0).max(7),
  reconnectSec: z.number().int().min(15).max(600),
  /** نظام وقت الشطرنج (يُتجاهل في الألعاب الأخرى) */
  timeControl: z.enum(TIME_CONTROLS),
  /** الاختبار: تصنيف الأسئلة (slug أو فارغ للكل) وصعوبتها (يُتجاهلان في الألعاب الأخرى) */
  quizCategory: z.string().regex(/^[a-z0-9_-]{1,40}$/).nullable(),
  quizDifficulty: z.enum(QUIZ_DIFFICULTIES).nullable(),
  absence: z.enum(["forfeit", "ai", "wait"]),
  successorId: z.string().uuid().nullable(),
  successorPolicy: z.enum(["moderator", "oldest_member", "none"]),
});
type BaseRoomSettings = z.infer<typeof zRoomSettings>;
/** إعدادات تستطيع إدارة المنصة قفلها على غرفة: القيمة المقفلة تسري على الجميع (المالك والمشرفون أيضاً) ولا يغيّرها المالك حتى ترفعها الإدارة */
export const LOCKABLE = ["chat", "voice", "spectators", "gifts"] as const;
export type AdminLocks = Partial<Pick<BaseRoomSettings, (typeof LOCKABLE)[number]>>;
export type RoomSettings = BaseRoomSettings & { adminLocks?: AdminLocks };
const DEFAULTS: Omit<RoomSettings, "mode" | "seats"> = {
  rotation: "winner_stays", allowPartners: true, queueJoin: "both", autoStart: true, joinPolicy: "request", spectators: "everyone", maxSpectators: 100,
  chat: "everyone", voice: "approval", spectatorsCanSpeak: false, gifts: true, effects: true, aiFill: false, aiLevel: "medium", aiMax: 1,
  reconnectSec: 120, timeControl: DEFAULT_TIME_CONTROL, quizCategory: null, quizDifficulty: null, absence: "forfeit", successorId: null, successorPolicy: "moderator",
};
/** يدمج الإعدادات مع الافتراضيات ويضبط النمط وعدد المقاعد حسب قواعد اللعبة */
export function normalizeSettings(slug: string, input: Partial<RoomSettings>, prev?: Partial<RoomSettings>): RoomSettings {
  const meta = metaFor(slug);
  if (!meta) throw badRequest("game_not_supported");
  const merged = { ...DEFAULTS, ...(prev ?? {}), ...input } as RoomSettings;
  const mode: GameMode = merged.mode && meta.modes.includes(merged.mode) ? merged.mode : meta.modes[0];
  const range = seatRange(slug, mode)!;
  const seats = Math.max(range[0], Math.min(range[1], merged.seats ?? range[1]));
  const out: RoomSettings = zRoomSettings.parse({ ...merged, mode, seats });
  if (mode !== "2v2") out.allowPartners = false;
  if (!meta.ai) out.aiFill = false;
  // قيود الإدارة لا تأتي من مدخلات المالك (يحذفها التحقق)، وتبقى قيمها نافذة مهما تغيّر غيرها
  const locks = prev?.adminLocks;
  if (locks && Object.keys(locks).length) Object.assign(out, locks, { adminLocks: locks });
  return out;
}
export const settingsOf = (r: Room): RoomSettings => r.settings as unknown as RoomSettings;

export const MOD_PERMS = ["requests", "spectators", "queue", "mute", "kick", "mic", "manage"] as const;
export type ModPerm = (typeof MOD_PERMS)[number];

const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const newCode = () => [...Array(6)].map(() => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join("");

// ───────────────────────── الحضور اللحظي (من يفتح صفحة الغرفة الآن) ─────────────────────────
const presence = new Map<string, Map<string, Set<string>>>();
export function presenceJoin(roomId: string, uid: string, sid: string) {
  let m = presence.get(roomId);
  if (!m) presence.set(roomId, (m = new Map()));
  const first = !m.has(uid);
  if (first) m.set(uid, new Set());
  m.get(uid)!.add(sid);
  return first;
}
/** يعيد true إن غادر المستخدم الغرفة بكل اتصالاته */
export function presenceLeave(roomId: string, uid: string, sid?: string) {
  const m = presence.get(roomId);
  const s = m?.get(uid);
  if (!m || !s) return false;
  if (sid) s.delete(sid); else s.clear();
  if (s.size) return false;
  m.delete(uid);
  if (!m.size) presence.delete(roomId);
  return true;
}
export const presentUsers = (roomId: string) => [...(presence.get(roomId)?.keys() ?? [])];
export const isPresent = (roomId: string, uid: string) => !!presence.get(roomId)?.has(uid);
export const presenceRooms = () => [...presence.keys()];

// ───────────────────────── القراءة والصلاحيات ─────────────────────────
export async function loadRoom(id: string) {
  const [r] = await db.select().from(R).where(eq(R.id, id));
  if (!r) throw notFound("room_not_found");
  return r;
}
export async function memberOf(roomId: string, uid: string) {
  const [m] = await db.select().from(M).where(and(eq(M.roomId, roomId), eq(M.userId, uid)));
  return m ?? null;
}
export const isMember = (m: Member | null): m is Member & { state: "member" } => !!m && m.state === "member";
async function slugOf(r: Room) {
  const [g] = await db.select({ slug: schema.games.slug, name: schema.games.name, active: schema.games.active }).from(schema.games).where(eq(schema.games.id, r.gameId));
  return g;
}

/**
 * المدير الفعلي الآن: المالك إن كان حاضراً، وإلا المدير البديل الذي عيّنه، وإلا حسب سياسة الغرفة
 * (أقدم مشرف حاضر، أو أقدم عضو حاضر). المالك يبقى مالكاً؛ هذا تفويض مؤقت أثناء غيابه.
 */
export async function actingManager(r: Room): Promise<string | null> {
  if (isPresent(r.id, r.ownerId)) return r.ownerId;
  const st = settingsOf(r);
  const present = presentUsers(r.id).filter((u) => u !== r.ownerId);
  if (!present.length) return null;
  const rows = await db.select().from(M).where(and(eq(M.roomId, r.id), inArray(M.userId, present), eq(M.state, "member"))).orderBy(asc(M.createdAt));
  if (st.successorId && rows.some((m) => m.userId === st.successorId)) return st.successorId;
  if (st.successorPolicy === "moderator") return rows.find((m) => m.role === "moderator")?.userId ?? null;
  if (st.successorPolicy === "oldest_member") return rows[0]?.userId ?? null;
  return null;
}

/** صلاحية محددة: المالك دائماً، والمدير الفعلي أثناء غياب المالك، والمشرف حسب صلاحياته المحفوظة */
export async function can(r: Room, uid: string, perm: ModPerm, m?: Member | null) {
  if (r.ownerId === uid) return true;
  const mm = m === undefined ? await memberOf(r.id, uid) : m;
  if (!isMember(mm)) return false;
  if (mm.role === "moderator" && mm.perms.includes(perm)) return true;
  return (await actingManager(r)) === uid;
}
export async function requirePerm(r: Room, uid: string, perm: ModPerm) {
  if (r.status === "closed") throw conflict("room_closed");
  if (!(await can(r, uid, perm))) throw forbidden("not_allowed");
}
export function requireOwner(r: Room, uid: string) {
  if (r.status === "closed") throw conflict("room_closed");
  if (r.ownerId !== uid) throw forbidden("owner_only");
}

/** هل يرى المستخدم الغرفة؟ العامة للجميع، والخاصة لأعضائها ومن دُعي أو طلب الانضمام */
export async function canViewRoom(r: Room, uid: string) {
  const m = await memberOf(r.id, uid);
  if (m?.state === "banned") return false;
  return r.isPublic || !!m;
}
/** هل يرى لوحة المباراة الجارية؟ (المشاهدة يمكن قصرها على الأعضاء أو إيقافها) */
export async function canWatchRoom(roomId: string, uid: string) {
  const r = await db.select().from(R).where(eq(R.id, roomId)).then((x) => x[0]);
  if (!r || r.status === "closed") return false;
  const m = await memberOf(r.id, uid);
  if (m?.state === "banned") return false;
  const st = settingsOf(r);
  if (st.spectators === "off") return r.ownerId === uid || (isMember(m) && m.role === "moderator");
  if (st.spectators === "members") return isMember(m);
  return r.isPublic || isMember(m);
}

// ───────────────────────── اللقطة المشتركة للغرفة ─────────────────────────
async function activeSession(roomId: string) {
  const [s] = await db.select({ id: GS.id }).from(GS).where(and(eq(GS.roomId, roomId), inArray(GS.status, ["waiting", "playing"]))).orderBy(desc(GS.createdAt)).limit(1);
  return s?.id ?? null;
}
const autoTimers = new Map<string, { at: number; t: NodeJS.Timeout }>();

/** ما يراه كل الحاضرين (بلا رمز الدعوة ولا طلبات الانضمام) */
export async function snapshot(r: Room) {
  const g = await slugOf(r);
  const st = settingsOf(r);
  const members = await db.select({ m: M, user: userCard }).from(M).innerJoin(U, eq(U.id, M.userId)).where(and(eq(M.roomId, r.id), eq(M.state, "member"))).orderBy(asc(M.createdAt)).limit(300);
  const queue = await db.select({ q: Q }).from(Q).where(eq(Q.roomId, r.id)).orderBy(asc(Q.pos), asc(Q.enqueuedAt));
  const present = presentUsers(r.id);
  const sid = await activeSession(r.id);
  const x = sid ? await loadMatch(sid) : null;
  const playing = new Set(x?.players.flatMap((p) => [p.p.userId, p.p.controllerId ?? p.p.userId]) ?? []);
  const cardIds = [...new Set([...present, ...queue.flatMap((e) => [e.q.userId, e.q.partnerId ?? e.q.userId])])];
  const cards = cardIds.length ? await db.select(userCard).from(U).where(inArray(U.id, cardIds)) : [];
  const card = new Map(cards.map((c) => [c.id, c]));
  const memberIds = new Set(members.map((m) => m.m.userId));
  const next = await nextUp(r, queue.map((e) => e.q));
  const watch = st.spectators !== "off";
  const { roomWatchPolicy } = await import("./match.js");
  roomWatchPolicy.set(r.id, st.spectators);
  const owner = members.find((m) => m.m.userId === r.ownerId)?.user ?? (await db.select(userCard).from(U).where(eq(U.id, r.ownerId)))[0];
  return {
    id: r.id, title: r.title, game: g?.slug, gameName: g?.name, isPublic: r.isPublic, status: r.status, settings: st, ownerId: r.ownerId, owner,
    matchesPlayed: r.matchesPlayed, lastActivityAt: r.lastActivityAt, createdAt: r.createdAt,
    actingManagerId: await actingManager(r),
    members: members.map((m) => ({ ...m.user, role: m.m.role, wins: m.m.wins, mic: m.m.mic, micMuted: m.m.micMuted, chatMuted: !!m.m.chatMutedUntil && m.m.chatMutedUntil > new Date(), present: present.includes(m.m.userId), online: isOnline(m.m.userId) })),
    spectators: present.filter((u) => !playing.has(u)).map((u) => ({ ...(card.get(u) ?? { id: u }), member: memberIds.has(u) })).slice(0, 100),
    spectatorCount: present.filter((u) => !playing.has(u)).length,
    queue: queue.map((e, i) => ({
      userId: e.q.userId, user: card.get(e.q.userId) ?? null, partnerId: e.q.partnerId, partner: e.q.partnerId ? card.get(e.q.partnerId) ?? null : null, partnerAccepted: e.q.partnerAccepted,
      pos: i + 1, enqueuedAt: e.q.enqueuedAt, online: isOnline(e.q.userId) && (!e.q.partnerId || isOnline(e.q.partnerId)), next: next.includes(e.q.userId),
    })),
    nextUp: next,
    match: x ? (watch ? matchView(x, null) : { ...matchView(x, null), state: null }) : null,
    nextStartAt: autoTimers.get(r.id)?.at ?? null,
  };
}
export async function pushRoom(roomId: string) {
  const [r] = await db.select().from(R).where(eq(R.id, roomId));
  if (r && r.status !== "closed") emitToRoom(`groom:${roomId}`, "groom:update", await snapshot(r));
}

// ───────────────────────── الطابور ─────────────────────────
type QRow = typeof Q.$inferSelect;
/** وحدات الطابور: فرد أو زوج مقبول، بالترتيب، مع تخطي غير المتصل (يحتفظ بمكانه) */
function units(queue: QRow[]) {
  return queue.filter((e) => isOnline(e.userId) && (!e.partnerId || (e.partnerAccepted && isOnline(e.partnerId))))
    .map((e) => (e.partnerId ? [e.userId, e.partnerId] : [e.userId]));
}
/** توزيع اللاعبين على المقاعد حسب النمط. الزوجان في الثنائي يلعبان في الفريق نفسه (مقعدان متقابلان) */
function assignSeats(mode: string, seats: number, unitsList: string[][], ai: { fill: boolean; max: number; level: (typeof AI_LEVELS)[number] }) {
  const out: SeatSpec[] = [];
  const picked: string[] = [];
  if (mode === "2v2") {
    const teams: string[][] = [[], []];
    for (const u of unitsList) {
      if (u.length === 2) { const t = teams.findIndex((x) => x.length === 0); if (t >= 0) teams[t] = [...u]; }
      else { const t = teams.findIndex((x) => x.length < 2); if (t >= 0) teams[t].push(u[0]); }
      if (teams[0].length === 2 && teams[1].length === 2) break;
    }
    const humans = teams[0].length + teams[1].length;
    const missing = 4 - humans;
    if (missing > 0 && (!ai.fill || missing > ai.max || humans === 0)) return null;
    // الفريق 0 في المقعدين 0 و2، والفريق 1 في 1 و3
    [[0, 2], [1, 3]].forEach((ss, t) => ss.forEach((seat, i) => {
      const uid = teams[t][i];
      if (uid) { out.push({ seat, userId: uid }); picked.push(uid); } else out.push({ seat, ai: ai.level });
    }));
    return { seats: out, picked };
  }
  const flat = unitsList.flat();
  const want = seats;
  const humans = flat.slice(0, want);
  const min = mode === "ffa" ? Math.min(2, want) : want;
  let total = humans.length;
  let aiCount = 0;
  if (total < min) {
    if (!ai.fill || !humans.length) return null;
    aiCount = Math.min(ai.max, min - total);
    if (total + aiCount < min) return null;
  } else if (mode === "ffa" && ai.fill && total < want) aiCount = Math.min(ai.max, want - total);
  humans.forEach((uid, i) => { out.push({ seat: i, userId: uid }); picked.push(uid); });
  for (let i = 0; i < aiCount; i++) out.push({ seat: total + i, ai: ai.level });
  total += aiCount;
  return { seats: out, picked };
}
async function nextUp(r: Room, queue?: QRow[]) {
  const st = settingsOf(r);
  const q = queue ?? (await db.select().from(Q).where(eq(Q.roomId, r.id)).orderBy(asc(Q.pos), asc(Q.enqueuedAt)));
  const a = assignSeats(st.mode, st.seats, units(q), { fill: st.aiFill, max: st.aiMax, level: st.aiLevel });
  return a?.picked ?? units(q).flat().slice(0, st.seats);
}
async function maxPos(roomId: string) {
  const [x] = (await db.execute(sql`SELECT coalesce(max(pos), 0)::int AS mx, coalesce(min(pos), 1)::int AS mn FROM game_room_queue WHERE room_id = ${roomId}`)).rows as Array<{ mx: number; mn: number }>;
  return x;
}
async function inQueueAnywhere(roomId: string, uid: string) {
  const [q] = await db.select().from(Q).where(and(eq(Q.roomId, roomId), or(eq(Q.userId, uid), eq(Q.partnerId, uid))));
  return q ?? null;
}
async function playingNow(roomId: string, uid: string) {
  const sid = await activeSession(roomId);
  if (!sid) return false;
  const x = await loadMatch(sid);
  return x.players.some((p) => p.p.userId === uid || p.p.controllerId === uid);
}

export async function enqueue(r: Room, uid: string, partnerId: string | null, by: string) {
  if (r.status === "closed") throw conflict("room_closed");
  const st = settingsOf(r);
  const m = await memberOf(r.id, uid);
  if (!isMember(m)) throw forbidden("members_only");
  if (await inQueueAnywhere(r.id, uid)) throw conflict("already_in_queue");
  if (await playingNow(r.id, uid)) throw conflict("already_playing");
  if (partnerId) {
    if (!st.allowPartners || st.queueJoin === "single") throw badRequest("partners_not_allowed");
    if (partnerId === uid) throw badRequest("invalid_partner");
    const pm = await memberOf(r.id, partnerId);
    if (!isMember(pm)) throw badRequest("partner_not_member");
    if ((await inQueueAnywhere(r.id, partnerId)) || (await playingNow(r.id, partnerId))) throw conflict("partner_busy");
  } else if (st.queueJoin === "pair" && st.mode === "2v2") throw badRequest("partner_required");
  const { mx } = await maxPos(r.id);
  // إضافة المالك أو المشرف لزوج تعتبر موافقة من الطرفين
  const accepted = !!partnerId && by !== uid;
  await db.insert(Q).values({ roomId: r.id, userId: uid, partnerId, partnerAccepted: accepted, pos: mx + 1 });
  await logEvent({ roomId: r.id, actorId: by, type: "queue_join", data: { userId: uid, partnerId } });
  if (partnerId && !accepted) {
    emitToUser(partnerId, "groom:partner", { roomId: r.id, from: uid });
    await notify({ userId: partnerId, type: "game_partner_request", actorId: uid, entityType: "game_room", entityId: r.id, data: { title: r.title } });
  }
  await afterQueueChange(r.id);
}
export async function respondPartner(r: Room, uid: string, accept: boolean) {
  const [e] = await db.select().from(Q).where(and(eq(Q.roomId, r.id), eq(Q.partnerId, uid)));
  if (!e) throw notFound("no_partner_request");
  if (accept) await db.update(Q).set({ partnerAccepted: true }).where(and(eq(Q.roomId, r.id), eq(Q.userId, e.userId)));
  else await db.update(Q).set({ partnerId: null, partnerAccepted: false }).where(and(eq(Q.roomId, r.id), eq(Q.userId, e.userId)));
  emitToUser(e.userId, "groom:partner", { roomId: r.id, from: uid, accepted: accept });
  await afterQueueChange(r.id);
}
/** خروج من الطابور. إن خرج أحد الزوجين يبقى الآخر في مكانه كفرد */
export async function dequeue(roomId: string, uid: string, by: string) {
  const del = await db.delete(Q).where(and(eq(Q.roomId, roomId), eq(Q.userId, uid))).returning();
  if (del[0]?.partnerId) {
    await db.insert(Q).values({ roomId, userId: del[0].partnerId, pos: del[0].pos, enqueuedAt: del[0].enqueuedAt }).onConflictDoNothing();
  }
  const upd = await db.update(Q).set({ partnerId: null, partnerAccepted: false }).where(and(eq(Q.roomId, roomId), eq(Q.partnerId, uid))).returning();
  if (del.length || upd.length) await logEvent({ roomId, actorId: by, type: "queue_leave", data: { userId: uid } });
  await afterQueueChange(roomId);
  return del.length + upd.length > 0;
}
/** تغيير ترتيب الطابور (المالك أو من يملك صلاحية الطابور) */
export async function moveInQueue(roomId: string, uid: string, toPos: number, by: string) {
  const q = await db.select().from(Q).where(eq(Q.roomId, roomId)).orderBy(asc(Q.pos), asc(Q.enqueuedAt));
  const i = q.findIndex((e) => e.userId === uid);
  if (i < 0) throw notFound("not_in_queue");
  const [e] = q.splice(i, 1);
  q.splice(Math.max(0, Math.min(q.length, toPos - 1)), 0, e);
  await db.transaction(async (tx) => { for (const [k, x] of q.entries()) await tx.update(Q).set({ pos: k + 1 }).where(and(eq(Q.roomId, roomId), eq(Q.userId, x.userId))); });
  await logEvent({ roomId, actorId: by, type: "queue_reorder", data: { userId: uid, toPos } });
  await afterQueueChange(roomId);
}

/** بعد أي تغيير في الطابور: تنبيه من اقترب دوره (مرة واحدة)، وتحديث الحاضرين، وفحص البدء التلقائي */
async function afterQueueChange(roomId: string) {
  const [r] = await db.select().from(R).where(eq(R.id, roomId));
  if (!r || r.status === "closed") return;
  const q = await db.select().from(Q).where(eq(Q.roomId, roomId)).orderBy(asc(Q.pos), asc(Q.enqueuedAt));
  const next = new Set(await nextUp(r, q));
  for (const e of q) {
    const ids = [e.userId, ...(e.partnerId && e.partnerAccepted ? [e.partnerId] : [])];
    if (!e.notifiedAt && ids.some((x) => next.has(x))) {
      await db.update(Q).set({ notifiedAt: new Date() }).where(and(eq(Q.roomId, roomId), eq(Q.userId, e.userId)));
      for (const id of ids) {
        emitToUser(id, "groom:turn", { roomId, title: r.title });
        await notify({ userId: id, type: "game_turn_soon", entityType: "game_room", entityId: roomId, data: { title: r.title } });
      }
    }
  }
  await maybeAutoStart(roomId);
  await pushRoom(roomId);
}

// ───────────────────────── بدء المباريات ─────────────────────────
const starting = new Set<string>();
/** بدء المباراة التالية من رأس الطابور (مع ملء المقاعد بالذكاء الاصطناعي إن سمح المالك) */
export async function startRoomMatch(roomId: string, actorId: string | null) {
  if (starting.has(roomId)) throw conflict("already_starting");
  starting.add(roomId);
  try {
    const r = await loadRoom(roomId);
    if (r.status === "closed") throw conflict("room_closed");
    const g = await slugOf(r);
    if (!g?.active) throw conflict("game_disabled");
    if (await activeSession(roomId)) throw conflict("match_in_progress");
    const st = settingsOf(r);
    const q = await db.select().from(Q).where(eq(Q.roomId, roomId)).orderBy(asc(Q.pos), asc(Q.enqueuedAt));
    const a = assignSeats(st.mode, st.seats, units(q), { fill: st.aiFill, max: st.aiMax, level: st.aiLevel });
    if (!a) throw conflict("not_enough_players");
    clearAutoStart(roomId);
    const s = await db.transaction(async (tx) => {
      const s = await createMatch({ slug: g.slug, hostId: r.ownerId, kind: "room", mode: st.mode, seats: a.seats, roomId, start: true, timeControl: st.timeControl, quiz: { category: st.quizCategory, difficulty: st.quizDifficulty } }, tx);
      await tx.delete(Q).where(and(eq(Q.roomId, roomId), or(inArray(Q.userId, a.picked), inArray(Q.partnerId, a.picked))));
      await tx.update(R).set({ lastActivityAt: new Date() }).where(eq(R.id, roomId));
      await logEvent({ roomId, sessionId: s.id, actorId, type: "match_started", data: { players: a.picked, ai: a.seats.filter((x) => !x.userId).length } }, tx);
      return s;
    });
    const { schedule } = await import("./match.js");
    schedule(s.id, 0);
    for (const uid of a.picked) await notify({ userId: uid, type: "game_match_started", entityType: "game_session", entityId: s.id, data: { game: g.slug, roomId, title: r.title } });
    broadcastMatch(await loadMatch(s.id));
    await pushRoom(roomId);
    return s;
  } finally { starting.delete(roomId); }
}

function clearAutoStart(roomId: string) {
  const a = autoTimers.get(roomId);
  if (a) clearTimeout(a.t);
  autoTimers.delete(roomId);
}
export const AUTO_START_MS = Number(process.env.GAME_AUTOSTART_MS ?? 10_000);
/** البدء التلقائي: عد تنازلي 10 ثوانٍ يظهر للجميع، ثم تبدأ المباراة إن بقي اللاعبون متاحين */
export async function maybeAutoStart(roomId: string) {
  const [r] = await db.select().from(R).where(eq(R.id, roomId));
  if (!r || r.status === "closed" || !settingsOf(r).autoStart || (await activeSession(roomId))) { clearAutoStart(roomId); return; }
  const st = settingsOf(r);
  const q = await db.select().from(Q).where(eq(Q.roomId, roomId)).orderBy(asc(Q.pos), asc(Q.enqueuedAt));
  if (!assignSeats(st.mode, st.seats, units(q), { fill: st.aiFill, max: st.aiMax, level: st.aiLevel })) { clearAutoStart(roomId); return; }
  if (autoTimers.has(roomId)) return;
  const at = Date.now() + AUTO_START_MS;
  const t = setTimeout(() => {
    autoTimers.delete(roomId);
    startRoomMatch(roomId, null).catch(() => pushRoom(roomId).catch(() => {}));
  }, AUTO_START_MS);
  t.unref?.();
  autoTimers.set(roomId, { at, t });
}

// ───────────────────────── بعد انتهاء كل مباراة: التدوير ─────────────────────────
async function rotateAfter(x: Loaded) {
  if (!x.s.roomId || x.s.kind !== "room") return;
  const [r] = await db.select().from(R).where(eq(R.id, x.s.roomId));
  if (!r || r.status === "closed") return;
  const st = settingsOf(r);
  const winners = x.players.filter((p) => p.p.result === "win");
  await db.update(R).set({ matchesPlayed: sql`${R.matchesPlayed} + 1`, lastActivityAt: new Date() }).where(eq(R.id, r.id));
  if (winners.length) {
    await db.update(M).set({ wins: sql`${M.wins} + 1` }).where(and(eq(M.roomId, r.id), inArray(M.userId, winners.map((w) => w.p.userId))));
    // بطل الغرفة: 10 انتصارات في الغرفة نفسها وهو الأعلى فيها
    const top = await db.select({ userId: M.userId, wins: M.wins }).from(M).where(eq(M.roomId, r.id)).orderBy(desc(M.wins)).limit(1);
    if (top[0] && top[0].wins >= 10 && winners.some((w) => w.p.userId === top[0].userId)) await awardAchievement(top[0].userId, "room_champion");
  }
  if (st.rotation === "manual") { await pushRoom(r.id); return; }
  // الأعضاء الحاليون فقط يعودون للطابور (من طُرد أو غادر لا يعود)
  const stillMembers = new Set((await db.select({ id: M.userId }).from(M).where(and(eq(M.roomId, r.id), eq(M.state, "member")))).map((m) => m.id));
  const humans = x.players.filter((p) => stillMembers.has(p.p.userId));
  const draw = !winners.length;
  const stay = st.rotation === "winner_stays" || st.rotation === "loser_spectates" ? humans.filter((p) => p.p.result === "win") : [];
  const toEnd = humans.filter((p) => !stay.includes(p) && !(st.rotation === "loser_spectates" && !draw && p.p.result === "loss"));
  // الزوجان (نفس الفريق في الثنائي) يعودان معاً كوحدة واحدة
  const asUnits = (ps: typeof humans) => {
    const out: string[][] = [];
    const used = new Set<string>();
    for (const p of ps) {
      if (used.has(p.p.userId)) continue;
      const mate = x.s.mode === "2v2" ? ps.find((o) => o !== p && o.p.team === p.p.team && !used.has(o.p.userId)) : undefined;
      used.add(p.p.userId);
      if (mate) { used.add(mate.p.userId); out.push([p.p.userId, mate.p.userId]); } else out.push([p.p.userId]);
    }
    return out;
  };
  const { mx, mn } = await maxPos(r.id);
  const headUnits = asUnits(stay);
  const tailUnits = asUnits(toEnd);
  await db.transaction(async (tx) => {
    for (const [i, u] of headUnits.entries()) await tx.insert(Q).values({ roomId: r.id, userId: u[0], partnerId: u[1] ?? null, partnerAccepted: !!u[1], pos: mn - headUnits.length + i }).onConflictDoNothing();
    for (const [i, u] of tailUnits.entries()) await tx.insert(Q).values({ roomId: r.id, userId: u[0], partnerId: u[1] ?? null, partnerAccepted: !!u[1], pos: mx + 1 + i }).onConflictDoNothing();
  });
  await logEvent({ roomId: r.id, sessionId: x.s.id, type: "rotation", data: { rotation: st.rotation, stay: headUnits, requeued: tailUnits } });
  await afterQueueChange(r.id);
}
onMatchFinished(rotateAfter);

/** إغلاق نهائي: تُلغى المباراة الجارية (بلا احتساب)، ويُفرغ الطابور، وتُغلق غرفة الصوت */
export async function closeRoom(r: Room, reason: string, actorId: string | null) {
  clearAutoStart(r.id);
  const sid = await activeSession(r.id);
  await db.transaction(async (tx) => {
    await tx.update(R).set({ status: "closed", closedAt: new Date(), closedReason: reason.slice(0, 40) }).where(eq(R.id, r.id));
    if (sid) await tx.update(GS).set({ status: "abandoned", finishedAt: new Date() }).where(and(eq(GS.id, sid), inArray(GS.status, ["waiting", "playing"])));
    await tx.delete(Q).where(eq(Q.roomId, r.id));
    await logEvent({ roomId: r.id, actorId, type: "room_closed", data: { reason } }, tx);
  });
  if (sid) { const { clearTimer } = await import("./match.js"); clearTimer(sid); broadcastMatch(await loadMatch(sid)); }
  const { rtcDeleteRoom } = await import("./rtc.js");
  await rtcDeleteRoom(r.rtcRoom);
  emitToRoom(`groom:${r.id}`, "groom:closed", { roomId: r.id, reason });
  getIo()?.in(`groom:${r.id}`).socketsLeave(`groom:${r.id}`);
  for (const u of presentUsers(r.id)) presenceLeave(r.id, u);
}

/** إخراج مستخدم من قناة الغرفة فوراً (طرد/حظر) */
export function evictFromRoom(roomId: string, uid: string, reason: string) {
  emitToUser(uid, "groom:kicked", { roomId, reason });
  getIo()?.in(`user:${uid}`).socketsLeave(`groom:${roomId}`);
  presenceLeave(roomId, uid);
}

export async function listRoomsFor(uid: string, scope: "mine" | "public", game?: string) {
  const g = game ? (await db.select({ id: schema.games.id }).from(schema.games).where(eq(schema.games.slug, game)))[0] : null;
  if (game && !g) return [];
  const base = scope === "mine"
    ? await db.select({ r: R, role: M.role, state: M.state }).from(M).innerJoin(R, eq(R.id, M.roomId)).where(and(eq(M.userId, uid), inArray(M.state, ["member", "invited", "requested"]), sql`${R.status} <> 'closed'`, g ? eq(R.gameId, g.id) : undefined)).orderBy(desc(R.lastActivityAt)).limit(100)
    : (await db.select({ r: R }).from(R).where(and(eq(R.isPublic, true), eq(R.status, "open"), g ? eq(R.gameId, g.id) : undefined)).orderBy(desc(R.lastActivityAt)).limit(100)).map((x) => ({ ...x, role: null, state: null }));
  if (!base.length) return [];
  const ids = base.map((b) => b.r.id);
  const counts = (await db.execute(sql`SELECT room_id AS "roomId", count(*)::int AS n FROM game_room_members WHERE state = 'member' AND room_id IN (${sql.join(ids.map((i) => sql`${i}`), sql`, `)}) GROUP BY room_id`)).rows as Array<{ roomId: string; n: number }>;
  const playing = await db.select({ roomId: GS.roomId }).from(GS).where(and(inArray(GS.roomId, ids), eq(GS.status, "playing")));
  const games = await db.select({ id: schema.games.id, slug: schema.games.slug, name: schema.games.name }).from(schema.games);
  const owners = await db.select(userCard).from(U).where(inArray(U.id, base.map((b) => b.r.ownerId)));
  return base.map((b) => ({
    id: b.r.id, title: b.r.title, game: games.find((x) => x.id === b.r.gameId)?.slug, gameName: games.find((x) => x.id === b.r.gameId)?.name, isPublic: b.r.isPublic, status: b.r.status,
    mode: settingsOf(b.r).mode, seats: settingsOf(b.r).seats, joinPolicy: settingsOf(b.r).joinPolicy, owner: owners.find((o) => o.id === b.r.ownerId), myRole: b.role, myState: b.state,
    members: counts.find((c) => c.roomId === b.r.id)?.n ?? 0, present: presentUsers(b.r.id).length, playing: playing.some((p) => p.roomId === b.r.id), lastActivityAt: b.r.lastActivityAt,
  }));
}

