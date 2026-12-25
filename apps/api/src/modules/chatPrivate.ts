/**
 * خصوصية المحادثة وأدوات التعاون:
 * - الملاحظات المشتركة: تحرير جماعي بنسخة (رفض التعديل المبني على نسخة قديمة 409) + سجل كامل + صلاحيات.
 * - المسودة المشتركة الحية: مربع كتابة منفصل يبدؤه العضو صراحة؛ نصها في ذاكرة الخادم فقط ولا يُحفظ،
 *   ولا يصل إلا لمن انضم إليها، وتنتهي فوراً بإيقافها أو بخروج الجميع أو بعد 30 دقيقة دون نشاط.
 *   صندوق الكتابة الخاص لا يُشارك أبداً.
 * - قفل المحادثات: رمز PIN مجزّأ بـ argon2، و5 محاولات خاطئة تحظر 5 دقائق، ورمز فتح قصير العمر لكل محادثة.
 */
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { requireAuth, me, hashPassword, verifyPassword } from "../lib/auth.js";
import { parse, idParam } from "../lib/validate.js";
import { badRequest, conflict, forbidden, notFound, tooMany } from "../lib/errors.js";
import { emitToUser, isOnline, onSocket } from "../lib/realtime.js";
import { moderateText } from "../lib/moderation.js";
import { userCard } from "../lib/social.js";
import { unlockToken } from "../lib/chatLock.js";
import { activeMemberIds, memberOf, requireMember } from "./messages.js";

const N = schema.conversationNotes, NR = schema.conversationNoteRevisions, CM = schema.conversationMembers, US = schema.userSettings;
const MAX_NOTES_PER_CHAT = 100;
const NOTE_BODY_MAX = 20_000;
const DRAFT_MAX = 4000;
const DRAFT_IDLE_MS = 30 * 60_000;
const PIN_MAX_FAILS = 5;
const PIN_LOCKOUT_MS = 5 * 60_000;
const uuidRe = /^[0-9a-f-]{36}$/;

// ── الملاحظات ──
type NoteRow = typeof N.$inferSelect;
async function canEditNote(n: NoteRow, uid: string) {
  if (n.editPolicy === "all" || n.createdBy === uid) return true;
  if (n.editPolicy === "creator") return false;
  const m = await memberOf(n.conversationId, uid);
  return !!m && ["owner", "admin"].includes(m.role);
}
async function canManageNote(n: NoteRow, uid: string) {
  if (n.createdBy === uid) return true;
  const m = await memberOf(n.conversationId, uid);
  return !!m && ["owner", "admin"].includes(m.role);
}
async function noteView(n: NoteRow, uid: string) {
  const ids = [n.createdBy, n.updatedBy].filter((x): x is string => !!x);
  const users = ids.length ? await db.select(userCard).from(schema.users).where(inArray(schema.users.id, ids)) : [];
  const u = (id: string | null) => users.find((x) => x.id === id) ?? null;
  return { ...n, createdByUser: u(n.createdBy), updatedByUser: u(n.updatedBy), canEdit: await canEditNote(n, uid), canManage: await canManageNote(n, uid) };
}
/** يبث الملاحظة لكل عضو بصلاحياته هو */
async function broadcastNote(n: NoteRow) {
  for (const uid of await activeMemberIds(n.conversationId)) emitToUser(uid, "note:update", await noteView(n, uid));
}
async function loadNote(id: string, uid: string) {
  const [n] = await db.select().from(N).where(eq(N.id, id));
  if (!n || !(await memberOf(n.conversationId, uid))) throw notFound("note_not_found");
  return n;
}
async function checkText(...t: string[]) {
  for (const x of t) if (x && (await moderateText(x)).blocked) throw badRequest("content_policy_violation");
}

// ── المسودة المشتركة (في الذاكرة فقط) ──
type Draft = { text: string; version: number; startedBy: string; startedAt: number; touchedAt: number; writer: string | null; joined: Set<string>; cursors: Map<string, number> };
const drafts = new Map<string, Draft>();
const draftStatus = (cid: string, d?: Draft) => ({ conversationId: cid, active: !!d, startedBy: d?.startedBy ?? null, joined: d ? [...d.joined] : [] });
const draftState = (cid: string, d: Draft) => ({ conversationId: cid, text: d.text, version: d.version, writer: d.writer, joined: [...d.joined], cursors: Object.fromEntries(d.cursors) });
async function emitStatus(cid: string) {
  const d = drafts.get(cid);
  for (const uid of await activeMemberIds(cid)) emitToUser(uid, "draft:status", draftStatus(cid, d));
}
function emitState(cid: string, d: Draft, except?: string) {
  for (const uid of d.joined) if (uid !== except) emitToUser(uid, "draft:state", draftState(cid, d));
}
export async function endDraft(cid: string, endedBy: string | null) {
  if (!drafts.delete(cid)) return false;
  for (const uid of await activeMemberIds(cid)) emitToUser(uid, "draft:status", { ...draftStatus(cid), endedBy });
  return true;
}
function leaveDraft(cid: string, uid: string) {
  const d = drafts.get(cid);
  if (!d || !d.joined.delete(uid)) return;
  d.cursors.delete(uid);
  if (!d.joined.size) void endDraft(cid, null);
  else { emitState(cid, d); void emitStatus(cid); }
}
/** للاختبارات ولمهمة التنظيف: إنهاء المسودات الخاملة */
export function sweepDrafts(now = Date.now()) {
  for (const [cid, d] of drafts) if (now - d.touchedAt > DRAFT_IDLE_MS) void endDraft(cid, null);
}
setInterval(() => sweepDrafts(), 60_000).unref();

// ── قفل المحادثات ──
async function lockSettings(uid: string) {
  const [s] = await db.select({ hash: US.chatLockHash, fails: US.chatLockFails, until: US.chatLockUntil }).from(US).where(eq(US.userId, uid));
  return s ?? { hash: null, fails: 0, until: null };
}
/** يتحقق من الرمز مع عدّاد محاولات محفوظ في القاعدة (يعمل مع أكثر من نسخة للخادم) */
async function verifyPin(uid: string, pin: string) {
  const s = await lockSettings(uid);
  if (!s.hash) throw badRequest("chat_lock_not_set");
  if (s.until && s.until > new Date()) throw tooMany("pin_locked_out", undefined, { until: s.until.toISOString() });
  if (await verifyPassword(s.hash, pin)) {
    if (s.fails || s.until) await db.update(US).set({ chatLockFails: 0, chatLockUntil: null }).where(eq(US.userId, uid));
    return;
  }
  const fails = s.fails + 1;
  if (fails >= PIN_MAX_FAILS) {
    const until = new Date(Date.now() + PIN_LOCKOUT_MS);
    await db.update(US).set({ chatLockFails: 0, chatLockUntil: until }).where(eq(US.userId, uid));
    throw tooMany("pin_locked_out", undefined, { until: until.toISOString() });
  }
  await db.update(US).set({ chatLockFails: fails }).where(eq(US.userId, uid));
  throw badRequest("wrong_pin", undefined, { remaining: PIN_MAX_FAILS - fails });
}
const pinSchema = z.string().regex(/^\d{4,8}$/, "pin_format");

export default async function chatPrivate(app: FastifyInstance) {
  // ── الملاحظات المشتركة ──
  app.get("/conversations/:id/notes", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const uid = me(req).id;
    await requireMember(id, uid);
    const rows = await db.select().from(N).where(eq(N.conversationId, id)).orderBy(desc(N.updatedAt)).limit(MAX_NOTES_PER_CHAT);
    return { items: await Promise.all(rows.map((n) => noteView(n, uid))) };
  });
  app.post("/conversations/:id/notes", { preHandler: requireAuth, config: { rateLimit: { max: 60, timeWindow: "1 hour" } } }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ title: z.string().trim().min(1).max(120), body: z.string().max(NOTE_BODY_MAX).default(""), editPolicy: z.enum(["all", "creator", "admins"]).default("all") }), req.body);
    const uid = me(req).id;
    await requireMember(id, uid);
    const [{ n: count }] = await db.select({ n: sql<number>`count(*)::int` }).from(N).where(eq(N.conversationId, id));
    if (count >= MAX_NOTES_PER_CHAT) throw badRequest("too_many_notes");
    await checkText(b.title, b.body);
    const note = await db.transaction(async (tx) => {
      const [n] = await tx.insert(N).values({ conversationId: id, title: b.title, body: b.body, editPolicy: b.editPolicy, createdBy: uid, updatedBy: uid }).returning();
      await tx.insert(NR).values({ noteId: n.id, version: 1, title: n.title, body: n.body, editedBy: uid });
      return n;
    });
    await broadcastNote(note);
    return { note: await noteView(note, uid) };
  });
  app.get("/notes/:id", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const uid = me(req).id;
    return { note: await noteView(await loadNote(id, uid), uid) };
  });
  app.patch("/notes/:id", { preHandler: requireAuth, config: { rateLimit: { max: 600, timeWindow: "1 hour" } } }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ title: z.string().trim().min(1).max(120).optional(), body: z.string().max(NOTE_BODY_MAX).optional(), editPolicy: z.enum(["all", "creator", "admins"]).optional(), baseVersion: z.number().int().min(1) }), req.body);
    const uid = me(req).id;
    const n = await loadNote(id, uid);
    const contentChange = b.title !== undefined || b.body !== undefined;
    if (contentChange && !(await canEditNote(n, uid))) throw forbidden("note_read_only");
    if (b.editPolicy !== undefined && b.editPolicy !== n.editPolicy && !(await canManageNote(n, uid))) throw forbidden("note_manage_forbidden");
    if (b.baseVersion !== n.version) throw conflict("note_conflict", undefined, { note: await noteView(n, uid) });
    await checkText(b.title ?? "", b.body ?? "");
    const updated = await db.transaction(async (tx) => {
      // التحديث مشروط بالنسخة: تعديلان متزامنان على النسخة نفسها لا ينجح إلا أحدهما
      const [u] = await tx.update(N).set({ ...(b.title !== undefined ? { title: b.title } : {}), ...(b.body !== undefined ? { body: b.body } : {}), ...(b.editPolicy ? { editPolicy: b.editPolicy } : {}),
        version: n.version + 1, updatedBy: uid, updatedAt: new Date() }).where(and(eq(N.id, id), eq(N.version, b.baseVersion))).returning();
      if (!u) return null;
      await tx.insert(NR).values({ noteId: id, version: u.version, title: u.title, body: u.body, editedBy: uid });
      return u;
    });
    if (!updated) { const [cur] = await db.select().from(N).where(eq(N.id, id)); throw conflict("note_conflict", undefined, { note: await noteView(cur, uid) }); }
    await broadcastNote(updated);
    return { note: await noteView(updated, uid) };
  });
  app.get("/notes/:id/history", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const uid = me(req).id;
    await loadNote(id, uid);
    const rows = await db.select({ id: NR.id, version: NR.version, title: NR.title, body: NR.body, createdAt: NR.createdAt, editedBy: NR.editedBy }).from(NR).where(eq(NR.noteId, id)).orderBy(desc(NR.version)).limit(200);
    const ids = [...new Set(rows.map((r) => r.editedBy).filter((x): x is string => !!x))];
    const users = ids.length ? await db.select(userCard).from(schema.users).where(inArray(schema.users.id, ids)) : [];
    return { items: rows.map((r) => ({ ...r, editor: users.find((u) => u.id === r.editedBy) ?? null })) };
  });
  app.delete("/notes/:id", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const uid = me(req).id;
    const n = await loadNote(id, uid);
    if (!(await canManageNote(n, uid))) throw forbidden("note_manage_forbidden");
    await db.delete(N).where(eq(N.id, id));
    for (const m of await activeMemberIds(n.conversationId)) emitToUser(m, "note:deleted", { id, conversationId: n.conversationId });
    return { ok: true };
  });

  // ── المسودة المشتركة: الحالة عند فتح المحادثة (بلا نص لمن لم ينضم) ──
  app.get("/conversations/:id/draft", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const uid = me(req).id;
    await requireMember(id, uid);
    const d = drafts.get(id);
    return { draft: { ...draftStatus(id, d), ...(d && d.joined.has(uid) ? draftState(id, d) : {}) } };
  });
  onSocket((socket, uid) => {
    type Ack = (r: unknown) => void;
    const ok = (cb: unknown, r: unknown) => { if (typeof cb === "function") (cb as Ack)(r); };
    const guard = async (cid: unknown) => typeof cid === "string" && uuidRe.test(cid) && !!(await memberOf(cid, uid));
    socket.on("draft:start", async (p: { conversationId?: string }, cb?: Ack) => {
      if (!(await guard(p?.conversationId))) return ok(cb, { error: "forbidden" });
      const cid = p.conversationId!;
      let d = drafts.get(cid);
      if (!d) { d = { text: "", version: 0, startedBy: uid, startedAt: Date.now(), touchedAt: Date.now(), writer: null, joined: new Set(), cursors: new Map() }; drafts.set(cid, d); }
      d.joined.add(uid); d.touchedAt = Date.now();
      await emitStatus(cid); emitState(cid, d);
      ok(cb, draftState(cid, d));
    });
    socket.on("draft:join", async (p: { conversationId?: string }, cb?: Ack) => {
      if (!(await guard(p?.conversationId))) return ok(cb, { error: "forbidden" });
      const d = drafts.get(p.conversationId!);
      if (!d) return ok(cb, { error: "no_draft" });
      d.joined.add(uid);
      await emitStatus(p.conversationId!); emitState(p.conversationId!, d);
      ok(cb, draftState(p.conversationId!, d));
    });
    socket.on("draft:leave", (p: { conversationId?: string }) => { if (typeof p?.conversationId === "string") leaveDraft(p.conversationId, uid); });
    socket.on("draft:edit", async (p: { conversationId?: string; text?: string; baseVersion?: number; cursor?: number }, cb?: Ack) => {
      const cid = p?.conversationId;
      const d = typeof cid === "string" ? drafts.get(cid) : undefined;
      // لا يكتب إلا من انضم، ويبقى عضواً (من غادر المجموعة يخرج من المسودة)
      if (!d || !d.joined.has(uid)) return ok(cb, { error: "not_joined" });
      if (!(await memberOf(cid!, uid))) { leaveDraft(cid!, uid); return ok(cb, { error: "forbidden" }); }
      if (typeof p.text !== "string" || p.text.length > DRAFT_MAX) return ok(cb, { error: "too_long" });
      // تعديل مبني على نسخة قديمة: يُرفض ويُعاد للكاتب النص الحالي ليكمل عليه
      if (p.baseVersion !== d.version) return ok(cb, { error: "stale", state: draftState(cid!, d) });
      d.text = p.text; d.version++; d.writer = uid; d.touchedAt = Date.now();
      if (typeof p.cursor === "number") d.cursors.set(uid, Math.max(0, Math.min(p.text.length, Math.floor(p.cursor))));
      emitState(cid!, d, uid);
      ok(cb, { version: d.version });
    });
    socket.on("draft:cursor", (p: { conversationId?: string; cursor?: number }) => {
      const d = typeof p?.conversationId === "string" ? drafts.get(p.conversationId) : undefined;
      if (!d || !d.joined.has(uid) || typeof p.cursor !== "number") return;
      d.cursors.set(uid, Math.max(0, Math.min(d.text.length, Math.floor(p.cursor))));
      for (const m of d.joined) if (m !== uid) emitToUser(m, "draft:cursor", { conversationId: p.conversationId, userId: uid, cursor: d.cursors.get(uid) });
    });
    // أي مشارك يستطيع إنهاء المسودة فوراً للجميع، ويُمسح نصها من الذاكرة
    socket.on("draft:end", async (p: { conversationId?: string }, cb?: Ack) => {
      if (!(await guard(p?.conversationId))) return ok(cb, { error: "forbidden" });
      ok(cb, { ended: await endDraft(p.conversationId!, uid) });
    });
    socket.on("disconnect", () => {
      // يخرج من المسودات فقط إن لم يبقَ له جهاز آخر متصل
      setTimeout(() => { if (!isOnline(uid)) for (const [cid, d] of drafts) if (d.joined.has(uid)) leaveDraft(cid, uid); }, 1500).unref();
    });
  });

  // ── قفل المحادثات ──
  app.get("/me/chat-lock", { preHandler: requireAuth }, async (req) => {
    const s = await lockSettings(me(req).id);
    return { enabled: !!s.hash, lockedOutUntil: s.until && s.until > new Date() ? s.until.toISOString() : null };
  });
  app.put("/me/chat-lock", { preHandler: requireAuth, config: { rateLimit: { max: 20, timeWindow: "1 hour" } } }, async (req) => {
    const b = parse(z.object({ pin: pinSchema, currentPin: pinSchema.optional() }), req.body);
    const uid = me(req).id;
    const s = await lockSettings(uid);
    if (s.hash) {
      if (!b.currentPin) throw badRequest("current_pin_required");
      await verifyPin(uid, b.currentPin);
    }
    await db.update(US).set({ chatLockHash: await hashPassword(b.pin), chatLockFails: 0, chatLockUntil: null }).where(eq(US.userId, uid));
    return { enabled: true };
  });
  // إزالة القفل كلياً: بالرمز، أو بكلمة مرور الحساب لمن نسي الرمز. تُفتح كل المحادثات المقفلة
  app.delete("/me/chat-lock", { preHandler: requireAuth, config: { rateLimit: { max: 20, timeWindow: "1 hour" } } }, async (req) => {
    const b = parse(z.object({ pin: pinSchema.optional(), password: z.string().min(1).max(200).optional() }).refine((v) => !!v.pin || !!v.password, "pin_or_password"), req.body);
    const uid = me(req).id;
    if (b.pin) await verifyPin(uid, b.pin);
    else {
      const [u] = await db.select({ h: schema.users.passwordHash }).from(schema.users).where(eq(schema.users.id, uid));
      if (!(await verifyPassword(u?.h ?? null, b.password!))) throw badRequest("wrong_password");
    }
    await db.update(US).set({ chatLockHash: null, chatLockFails: 0, chatLockUntil: null }).where(eq(US.userId, uid));
    await db.update(CM).set({ locked: false }).where(eq(CM.userId, uid));
    return { enabled: false };
  });
  app.post("/conversations/:id/lock", { preHandler: requireAuth, config: { rateLimit: { max: 60, timeWindow: "1 hour" } } }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ locked: z.boolean(), pin: pinSchema.optional() }), req.body);
    const uid = me(req).id;
    await requireMember(id, uid);
    if (b.locked) { if (!(await lockSettings(uid)).hash) throw badRequest("chat_lock_not_set"); }
    else { if (!b.pin) throw badRequest("pin_required"); await verifyPin(uid, b.pin); }
    await db.update(CM).set({ locked: b.locked }).where(and(eq(CM.conversationId, id), eq(CM.userId, uid)));
    emitToUser(uid, "conversation:lock", { conversationId: id, locked: b.locked });
    return { locked: b.locked };
  });
  app.post("/conversations/:id/unlock", { preHandler: requireAuth, config: { rateLimit: { max: 30, timeWindow: "15 minutes" } } }, async (req) => {
    const { id } = parse(idParam, req.params);
    const { pin } = parse(z.object({ pin: pinSchema }), req.body);
    const uid = me(req).id;
    const m = await requireMember(id, uid);
    if (!m.locked) return { token: null, expiresAt: null };
    await verifyPin(uid, pin);
    return unlockToken(uid, id);
  });
}
