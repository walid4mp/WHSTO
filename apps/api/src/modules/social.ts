import { staticUrl } from "../lib/identity.js";
import { waveformPeaks } from "../lib/reel-mix.js";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { and, desc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { requireAuth, requireVerified, me } from "../lib/auth.js";
import { can, requirePermission } from "../lib/rbac.js";
import { parse, idParam, zUsername } from "../lib/validate.js";
import { badRequest, conflict, forbidden, notFound, tooMany } from "../lib/errors.js";
import { adminAudit } from "../lib/audit.js";
import { notify } from "../lib/notify.js";
import { userCard } from "../lib/social.js";
import { BUILTIN_RESERVED, SOCIAL_DEFAULTS, SOCIAL_KEYS, invalidateSocial, social, type SocialKey } from "../lib/social-settings.js";
import { reelEditSchema } from "../lib/editor.js";
import { mediaView } from "./media.js";
import { loadVisiblePost } from "./posts.js";
import { emitToUser } from "../lib/realtime.js";

const U = schema.users, UC = schema.usernameChanges, D = schema.postDrafts, MT = schema.musicTracks;
/** الاسم القديم يبقى محجوزاً لصاحبه هذه المدة بعد التغيير (منع انتحال الحساب فور تركه) */
const RELEASE_DAYS = 14;

// ───────────── اسم المستخدم ─────────────
type Check = { ok: true } | { ok: false; reason: "format" | "same" | "taken" | "reserved" | "recently_used" | "pending_by_other" };
export async function checkUsername(name: string, uid: string): Promise<Check> {
  if (!zUsername.safeParse(name).success) return { ok: false, reason: "format" };
  const lower = name.toLowerCase();
  const [meRow] = await db.select({ username: U.username }).from(U).where(eq(U.id, uid));
  if (meRow?.username.toLowerCase() === lower) return { ok: false, reason: "same" };
  const policy = await social("username.policy");
  const reserved = new Set([...BUILTIN_RESERVED, ...(policy.reserved ?? []).map((r) => r.toLowerCase())]);
  if (reserved.has(lower) || /^whsto/.test(lower)) return { ok: false, reason: "reserved" };
  const [taken] = await db.select({ id: U.id }).from(U).where(and(sql`lower(${U.username}) = ${lower}`, ne(U.id, uid)));
  if (taken) return { ok: false, reason: "taken" };
  const [recent] = await db.select({ id: UC.id }).from(UC).where(and(sql`lower(${UC.oldUsername}) = ${lower}`, eq(UC.status, "applied"), ne(UC.userId, uid),
    sql`${UC.decidedAt} > now() - make_interval(days => ${RELEASE_DAYS})`));
  if (recent) return { ok: false, reason: "recently_used" };
  const [pend] = await db.select({ id: UC.id }).from(UC).where(and(sql`lower(${UC.newUsername}) = ${lower}`, eq(UC.status, "pending"), ne(UC.userId, uid)));
  if (pend) return { ok: false, reason: "pending_by_other" };
  return { ok: true };
}

/** موعد السماح بالتغيير التالي (آخر تغيير مُطبَّق + مدة الإدارة) */
async function nextAllowedAt(uid: string) {
  const policy = await social("username.policy");
  const [u] = await db.select({ at: U.usernameChangedAt }).from(U).where(eq(U.id, uid));
  if (!u?.at) return null;
  const next = new Date(u.at.getTime() + policy.cooldownDays * 86400_000);
  return next > new Date() ? next : null;
}

/** يطبق الاسم الجديد: الروابط والرسائل والمنشورات مرتبطة بمعرّف المستخدم، فلا شيء آخر يتغير */
async function applyUsername(uid: string, newName: string, changeId: string, adminId: string | null) {
  await db.transaction(async (tx) => {
    await tx.update(U).set({ username: newName, usernameChangedAt: new Date(), updatedAt: new Date() }).where(eq(U.id, uid));
    await tx.update(UC).set({ status: "applied", decidedAt: new Date(), adminId }).where(eq(UC.id, changeId));
    // أي طلب آخر معلق لنفس الاسم من شخص آخر لم يعد ممكناً
    await tx.update(UC).set({ status: "rejected", decidedAt: new Date(), adminNote: "name_taken" }).where(and(eq(UC.status, "pending"), sql`lower(${UC.newUsername}) = ${newName.toLowerCase()}`, ne(UC.id, changeId)));
  });
}

/**
 * طلب تغيير الاسم حسب سياسة الإدارة: تلقائي (يُطبّق فوراً)، بموافقة (يُنشأ طلب معلق)، أو من الإدارة فقط.
 * يُستدعى من الإعدادات ومن تعديل الملف الشخصي (للتوافق مع النسخ القديمة).
 */
export async function requestUsernameChange(uid: string, newName: string, reason?: string) {
  const policy = await social("username.policy");
  if (policy.mode === "admin_only") throw forbidden("username_admin_only");
  if (policy.requireReason && !reason?.trim()) throw badRequest("reason_required");
  const chk = await checkUsername(newName, uid);
  if (!chk.ok) throw (chk.reason === "taken" || chk.reason === "recently_used" || chk.reason === "pending_by_other" ? conflict(`username_${chk.reason}`) : badRequest(`username_${chk.reason}`));
  const next = await nextAllowedAt(uid);
  if (next) throw tooMany("username_cooldown", undefined, { nextAt: next.toISOString() });
  const [pending] = await db.select({ id: UC.id }).from(UC).where(and(eq(UC.userId, uid), eq(UC.status, "pending")));
  if (pending) throw conflict("username_request_pending");
  // منع التحايل بطلبات متكررة: 3 طلبات على الأكثر خلال مدة الانتظار
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(UC).where(and(eq(UC.userId, uid), eq(UC.source, "user"), sql`${UC.createdAt} > now() - make_interval(days => ${Math.max(1, policy.cooldownDays)})`));
  if (n >= 3) throw tooMany("username_too_many_requests");
  const [me0] = await db.select({ username: U.username }).from(U).where(eq(U.id, uid));
  let row: typeof UC.$inferSelect;
  try {
    [row] = await db.insert(UC).values({ userId: uid, oldUsername: me0.username, newUsername: newName, reason: reason?.trim() || null }).returning();
  } catch (e) {
    if (((e as { cause?: { code?: string } }).cause?.code ?? (e as { code?: string }).code) === "23505") throw conflict("username_pending_by_other");
    throw e;
  }
  if (policy.mode === "auto") {
    await applyUsername(uid, newName, row.id, null);
    return { status: "applied" as const, request: { ...row, status: "applied" } };
  }
  return { status: "pending" as const, request: row };
}

const SETTING_SCHEMAS: Record<SocialKey, z.ZodTypeAny> = {
  "social.comments": z.object({ enabled: z.boolean(), reactions: z.boolean(), pinning: z.boolean(), maxLength: z.number().int().min(50).max(2000), perHour: z.number().int().min(1).max(1000) }).partial(),
  "social.mentions": z.object({ enabled: z.boolean(), maxPerItem: z.number().int().min(0).max(50), notify: z.boolean() }).partial(),
  "social.reels": z.object({ enabled: z.boolean(), maxDurationSec: z.number().int().min(5).max(600), allowDownloadDefault: z.boolean(), allowRemixDefault: z.boolean() }).partial(),
  "social.reelEditor": z.object({ text: z.boolean(), music: z.boolean(), stickers: z.boolean(), drawing: z.boolean(), filters: z.boolean(), speed: z.boolean(), trim: z.boolean(), cover: z.boolean(), drafts: z.boolean(), maxDrafts: z.number().int().min(0).max(100) }).partial(),
  "social.music": z.object({ library: z.boolean(), userUpload: z.boolean(), maxClipSec: z.number().int().min(5).max(600) }).partial(),
  "social.stickers": z.object({ emoji: z.boolean(), whsto: z.boolean(), gif: z.boolean(), poll: z.boolean(), question: z.boolean(), mention: z.boolean(), location: z.boolean() }).partial(),
  "social.presence": z.object({ enabled: z.boolean(), lastSeen: z.boolean(), typing: z.boolean() }).partial(),
  "social.messaging": z.object({ readReceipts: z.boolean(), deliveryReceipts: z.boolean(), profileShare: z.boolean(), maxFileMb: z.number().int().min(1).max(2048) }).partial(),
  "social.calls": z.object({ logInChat: z.boolean() }).partial(),
  "stats.policy": z.object({ discloseAdjusted: z.boolean() }).partial(),
  "username.policy": z.object({ mode: z.enum(["auto", "approval", "admin_only"]), cooldownDays: z.number().int().min(0).max(3650), requireReason: z.boolean(), reserved: z.array(z.string().trim().toLowerCase().regex(/^[a-z0-9_.]{2,32}$/)).max(1000) }).partial(),
};

export default async function socialRoutes(app: FastifyInstance) {
  /** ما يحتاجه التطبيق والموقع لإظهار الأدوات المفعّلة فقط */
  app.get("/social/config", async () => {
    const out: Record<string, unknown> = {};
    for (const k of SOCIAL_KEYS) out[k] = await social(k);
    const up = out["username.policy"] as { reserved?: unknown };
    out["username.policy"] = { ...up, reserved: undefined };
    return { config: out };
  });

  // ── اسم المستخدم ──
  app.get("/me/username", { preHandler: requireAuth }, async (req) => {
    const uid = me(req).id;
    const policy = await social("username.policy");
    const [u] = await db.select({ username: U.username, changedAt: U.usernameChangedAt }).from(U).where(eq(U.id, uid));
    const history = await db.select().from(UC).where(eq(UC.userId, uid)).orderBy(desc(UC.createdAt)).limit(20);
    return { username: u.username, changedAt: u.changedAt, policy: { mode: policy.mode, cooldownDays: policy.cooldownDays, requireReason: policy.requireReason },
      nextAllowedAt: await nextAllowedAt(uid), pending: history.find((h) => h.status === "pending") ?? null,
      history: history.map(({ adminId: _a, ...h }) => h) }; // eslint-disable-line @typescript-eslint/no-unused-vars
  });
  app.get("/username/check", { preHandler: requireAuth, config: { rateLimit: { max: 60, timeWindow: "1 minute" } } }, async (req) => {
    const { u } = parse(z.object({ u: z.string().trim().max(40) }), req.query);
    const r = await checkUsername(u, me(req).id);
    return r.ok ? { available: true } : { available: false, reason: r.reason };
  });
  app.post("/me/username", { preHandler: requireVerified, config: { rateLimit: { max: 10, timeWindow: "1 hour" } } }, async (req) => {
    const b = parse(z.object({ username: zUsername, reason: z.string().trim().max(300).optional() }), req.body);
    return requestUsernameChange(me(req).id, b.username, b.reason);
  });
  app.delete("/me/username/request", { preHandler: requireAuth }, async (req) => {
    const r = await db.update(UC).set({ status: "cancelled", decidedAt: new Date() }).where(and(eq(UC.userId, me(req).id), eq(UC.status, "pending"))).returning({ id: UC.id });
    if (!r.length) throw notFound();
    return { ok: true };
  });

  // ── مسودات الريلز ──
  const draftBody = z.object({
    kind: z.enum(["reel"]).default("reel"), mediaId: z.string().uuid().nullable().optional(), coverMediaId: z.string().uuid().nullable().optional(),
    body: z.string().max(5000).default(""),
    /** حالة المحرر كما هي (التحرير + إعدادات النشر) */
    state: z.object({ edit: reelEditSchema.partial().optional(), settings: z.record(z.string(), z.unknown()).optional() }).passthrough().default({}),
  });
  async function ownMedia(uid: string, ids: Array<string | null | undefined>) {
    const list = ids.filter((x): x is string => !!x);
    if (!list.length) return;
    const rows = await db.select({ id: schema.media.id }).from(schema.media).where(and(inArray(schema.media.id, list), eq(schema.media.ownerId, uid)));
    if (rows.length !== new Set(list).size) throw badRequest("invalid_media");
  }
  const draftView = async (d: typeof D.$inferSelect) => {
    const ms = [d.mediaId, d.coverMediaId].filter((x): x is string => !!x);
    const rows = ms.length ? await db.select().from(schema.media).where(inArray(schema.media.id, ms)) : [];
    const mv = (id: string | null) => { const m = id ? rows.find((r) => r.id === id) : null; return m ? mediaView(m) : null; };
    return { ...d, media: mv(d.mediaId), cover: mv(d.coverMediaId) };
  };
  app.get("/me/reel-drafts", { preHandler: requireAuth }, async (req) => {
    const rows = await db.select().from(D).where(eq(D.userId, me(req).id)).orderBy(desc(D.updatedAt)).limit(100);
    return { items: await Promise.all(rows.map(draftView)) };
  });
  app.get("/me/reel-drafts/:id", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const [d] = await db.select().from(D).where(and(eq(D.id, id), eq(D.userId, me(req).id)));
    if (!d) throw notFound();
    return { draft: await draftView(d) };
  });
  app.post("/me/reel-drafts", { preHandler: requireVerified, config: { rateLimit: { max: 120, timeWindow: "1 hour" } } }, async (req) => {
    const b = parse(draftBody, req.body);
    const uid = me(req).id;
    const ed = await social("social.reelEditor");
    if (!ed.drafts) throw forbidden("feature_disabled");
    const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(D).where(eq(D.userId, uid));
    if (n >= ed.maxDrafts) throw tooMany("too_many_drafts", undefined, { max: ed.maxDrafts });
    await ownMedia(uid, [b.mediaId, b.coverMediaId]);
    const [d] = await db.insert(D).values({ userId: uid, kind: b.kind, mediaId: b.mediaId ?? null, coverMediaId: b.coverMediaId ?? null, body: b.body, state: b.state }).returning();
    return { draft: await draftView(d) };
  });
  app.patch("/me/reel-drafts/:id", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(draftBody.partial(), req.body);
    await ownMedia(me(req).id, [b.mediaId, b.coverMediaId]);
    const [d] = await db.update(D).set({ ...b, updatedAt: new Date() }).where(and(eq(D.id, id), eq(D.userId, me(req).id))).returning();
    if (!d) throw notFound();
    return { draft: await draftView(d) };
  });
  app.delete("/me/reel-drafts/:id", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const r = await db.delete(D).where(and(eq(D.id, id), eq(D.userId, me(req).id))).returning({ id: D.id });
    if (!r.length) throw notFound();
    return { ok: true };
  });

  // ── مكتبة الموسيقى ──
  const trackView = (t: typeof MT.$inferSelect, m: typeof schema.media.$inferSelect | null) => {
    const v = m ? mediaView(m) : null;
    const url = t.srcPath ? staticUrl(t.srcPath) : v ? v.urls.audio ?? Object.values(v.urls)[0] ?? null : null;
    return { id: t.id, title: t.title, artist: t.artist, genre: t.genre, durationMs: t.durationMs || m?.durationMs || 0, coverUrl: t.coverUrl, url, usageCount: t.usageCount, license: t.license, licenseNote: t.licenseNote };
  };
  app.get("/music", { preHandler: requireAuth }, async (req) => {
    const q = parse(z.object({ q: z.string().trim().max(60).optional(), genre: z.string().max(32).optional() }), req.query);
    if (!(await social("social.music")).library) return { items: [] };
    const like = q.q ? `%${q.q.toLowerCase().replace(/[\\%_]/g, (m) => "\\" + m)}%` : null;
    const rows = await db.select({ t: MT, m: schema.media }).from(MT).leftJoin(schema.media, eq(schema.media.id, MT.mediaId))
      .where(and(eq(MT.active, true), sql`(${MT.srcPath} IS NOT NULL OR ${schema.media.status} = 'ready')`, q.genre ? eq(MT.genre, q.genre) : undefined,
        like ? sql`(lower(${MT.title}) LIKE ${like} OR lower(coalesce(${MT.artist}, '')) LIKE ${like})` : undefined))
      .orderBy(MT.sort, desc(MT.usageCount)).limit(100);
    return { items: rows.map((r) => trackView(r.t, r.m)) };
  });

  /** شكل موجة مقطع (من المكتبة أو ملف صوتي رفعه المستخدم نفسه) لشريط القص */
  app.get("/music/waveform", { preHandler: requireAuth, config: { rateLimit: { max: 60, timeWindow: "1 minute" } } }, async (req) => {
    const q = parse(z.object({ trackId: z.string().uuid().optional(), mediaId: z.string().uuid().optional() })
      .refine((v) => !!v.trackId !== !!v.mediaId, "music_source"), req.query);
    if (q.trackId) {
      const [t] = await db.select({ id: MT.id }).from(MT).where(and(eq(MT.id, q.trackId), eq(MT.active, true)));
      if (!t) throw notFound("invalid_music");
    } else {
      const [m] = await db.select({ ownerId: schema.media.ownerId, kind: schema.media.kind }).from(schema.media).where(eq(schema.media.id, q.mediaId!));
      if (!m || m.ownerId !== me(req).id) throw notFound("invalid_music");
    }
    const peaks = await waveformPeaks(q).catch(() => null);
    if (!peaks) throw notFound("invalid_music");
    return { peaks };
  });

  // ── ملصقات الريلز: تصويت أو إجابة ──
  app.post("/posts/:id/interact", { preHandler: requireVerified }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ stickerIndex: z.number().int().min(0).max(9), value: z.string().trim().min(1).max(500) }), req.body);
    const p = await loadVisiblePost(id, me(req).id);
    const st = ((p.edit as { stickers?: Array<{ type?: string; options?: string[] }> })?.stickers ?? [])[b.stickerIndex];
    if (!st || (st.type !== "poll" && st.type !== "question")) throw badRequest("invalid_sticker");
    if (st.type === "poll" && !st.options?.includes(b.value)) throw badRequest("invalid_option");
    const ins = await db.insert(schema.postInteractions).values({ postId: id, userId: me(req).id, stickerIndex: b.stickerIndex, kind: st.type === "poll" ? "poll_vote" : "answer", value: b.value }).onConflictDoNothing().returning();
    if (!ins.length) throw badRequest("already_voted");
    const results = st.type === "poll" ? (await db.execute(sql`SELECT value, count(*)::int AS n FROM post_interactions WHERE post_id = ${id} AND sticker_index = ${b.stickerIndex} AND kind = 'poll_vote' GROUP BY value`)).rows : null;
    return { ok: true, results };
  });
  app.get("/posts/:id/interactions", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const p = await loadVisiblePost(id, me(req).id);
    const polls = (await db.execute(sql`SELECT sticker_index AS "stickerIndex", value, count(*)::int AS n FROM post_interactions WHERE post_id = ${id} AND kind = 'poll_vote' GROUP BY 1, 2`)).rows;
    const mine = await db.select({ stickerIndex: schema.postInteractions.stickerIndex, value: schema.postInteractions.value }).from(schema.postInteractions)
      .where(and(eq(schema.postInteractions.postId, id), eq(schema.postInteractions.userId, me(req).id), eq(schema.postInteractions.kind, "poll_vote")));
    // الإجابات يراها صاحب الريلز فقط
    const answers = p.authorId === me(req).id ? await db.select({ ...userCard, stickerIndex: schema.postInteractions.stickerIndex, value: schema.postInteractions.value })
      .from(schema.postInteractions).innerJoin(U, eq(U.id, schema.postInteractions.userId)).where(and(eq(schema.postInteractions.postId, id), eq(schema.postInteractions.kind, "answer"))).limit(500) : null;
    return { polls, mine, answers };
  });

  // ───────────── الإدارة ─────────────
  app.get("/admin/social/settings", { preHandler: requirePermission("social.manage") }, async () => {
    const out: Record<string, unknown> = {};
    for (const k of SOCIAL_KEYS) out[k] = await social(k);
    return { settings: out, defaults: SOCIAL_DEFAULTS };
  });
  app.put("/admin/social/settings/:key", { preHandler: requirePermission("social.manage") }, async (req) => {
    const { key } = parse(z.object({ key: z.enum(SOCIAL_KEYS as [SocialKey, ...SocialKey[]]) }), req.params);
    // سياسة الأرقام المعدّلة يقررها من يملك صلاحية تعديل الأرقام فقط
    if (key === "stats.policy" && !(await can(me(req), "stats.adjust"))) throw forbidden("missing_permission", "stats.adjust");
    const value = parse(SETTING_SCHEMAS[key], req.body) as Record<string, unknown>;
    const before = await social(key);
    const merged = { ...before, ...value };
    await db.insert(schema.siteSettings).values({ key, value: merged, updatedBy: me(req).id })
      .onConflictDoUpdate({ target: schema.siteSettings.key, set: { value: merged, updatedBy: me(req).id, updatedAt: new Date() } });
    invalidateSocial(key);
    await adminAudit(req, "social.settings", "site_setting", undefined, { key, value: merged }, before);
    return { ok: true, value: merged };
  });

  // طلبات تغيير اسم المستخدم
  app.get("/admin/username-requests", { preHandler: requirePermission("usernames.review") }, async (req) => {
    const q = parse(z.object({ status: z.enum(["pending", "applied", "rejected", "cancelled", "all"]).default("pending"), q: z.string().trim().max(40).optional() }), req.query);
    const rows = await db.select({ r: UC, user: userCard }).from(UC).innerJoin(U, eq(U.id, UC.userId))
      .where(and(q.status === "all" ? undefined : eq(UC.status, q.status),
        q.q ? sql`(lower(${UC.newUsername}) LIKE ${"%" + q.q.toLowerCase() + "%"} OR lower(${UC.oldUsername}) LIKE ${"%" + q.q.toLowerCase() + "%"})` : undefined))
      .orderBy(desc(UC.createdAt)).limit(200);
    const [{ pending }] = (await db.execute(sql`SELECT count(*)::int AS pending FROM username_changes WHERE status = 'pending'`)).rows as Array<{ pending: number }>;
    return { items: rows.map((r) => ({ ...r.r, user: r.user })), pending };
  });
  app.post("/admin/username-requests/:id/decide", { preHandler: requirePermission("usernames.review") }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ decision: z.enum(["approve", "reject"]), note: z.string().trim().max(300).optional() }), req.body);
    const [r] = await db.select().from(UC).where(eq(UC.id, id));
    if (!r) throw notFound();
    if (r.status !== "pending") throw conflict("already_decided");
    if (b.decision === "approve") {
      // يُعاد التحقق لحظة الموافقة (ربما أخذ أحدهم الاسم أو تغيّرت القائمة المحجوزة)
      const chk = await checkUsername(r.newUsername, r.userId);
      if (!chk.ok && chk.reason !== "pending_by_other") throw conflict(`username_${chk.reason}`);
      await applyUsername(r.userId, r.newUsername, r.id, me(req).id);
      if (b.note) await db.update(UC).set({ adminNote: b.note }).where(eq(UC.id, id));
    } else {
      await db.update(UC).set({ status: "rejected", decidedAt: new Date(), adminId: me(req).id, adminNote: b.note ?? null }).where(eq(UC.id, id));
    }
    await notify({ userId: r.userId, type: "username_change", entityType: "username_change", entityId: id, data: { decision: b.decision, newUsername: r.newUsername, note: b.note ?? null } });
    emitToUser(r.userId, "username:decided", { id, decision: b.decision, username: b.decision === "approve" ? r.newUsername : null });
    await adminAudit(req, `username.${b.decision}`, "user", r.userId, { requestId: id, from: r.oldUsername, to: r.newUsername, note: b.note ?? null });
    return { ok: true };
  });
  /** تغيير مباشر من الإدارة (يتجاوز مدة الانتظار ويُسجَّل في السجل) */
  app.post("/admin/users/:id/username", { preHandler: requirePermission("users.manage") }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ username: zUsername, note: z.string().trim().min(3).max(300) }), req.body);
    const chk = await checkUsername(b.username, id);
    if (!chk.ok && chk.reason !== "reserved") throw (chk.reason === "format" || chk.reason === "same" ? badRequest(`username_${chk.reason}`) : conflict(`username_${chk.reason}`));
    const [u] = await db.select({ username: U.username }).from(U).where(eq(U.id, id));
    if (!u) throw notFound();
    await db.update(UC).set({ status: "cancelled", decidedAt: new Date(), adminNote: "superseded_by_admin" }).where(and(eq(UC.userId, id), eq(UC.status, "pending")));
    const [row] = await db.insert(UC).values({ userId: id, oldUsername: u.username, newUsername: b.username, source: "admin", adminNote: b.note }).returning();
    await applyUsername(id, b.username, row.id, me(req).id);
    await notify({ userId: id, type: "username_change", entityType: "username_change", entityId: row.id, data: { decision: "approve", newUsername: b.username, byAdmin: true } });
    await adminAudit(req, "username.set", "user", id, { from: u.username, to: b.username, note: b.note });
    return { ok: true };
  });

  // مكتبة الموسيقى (الإدارة): ملف صوتي مرفوع + بيانات الترخيص إلزامية
  app.get("/admin/music", { preHandler: requirePermission("music.manage") }, async () => {
    const rows = await db.select({ t: MT, m: schema.media }).from(MT).leftJoin(schema.media, eq(schema.media.id, MT.mediaId)).orderBy(MT.sort, desc(MT.createdAt)).limit(500);
    return { items: rows.map((r) => ({ ...trackView(r.t, r.m), active: r.t.active, sort: r.t.sort, bundled: !!r.t.srcPath, mediaStatus: r.m?.status ?? "ready", createdAt: r.t.createdAt })) };
  });
  const trackBody = z.object({
    title: z.string().trim().min(1).max(120), artist: z.string().trim().max(120).nullable().optional(), genre: z.string().trim().max(32).nullable().optional(),
    coverUrl: z.string().url().max(500).nullable().optional(),
    license: z.enum(["owned", "royalty_free", "licensed", "cc_by"]), licenseNote: z.string().trim().max(300).nullable().optional(),
    active: z.boolean().default(true), sort: z.number().int().min(0).max(100000).default(0),
  });
  app.post("/admin/music", { preHandler: requirePermission("music.manage") }, async (req) => {
    const b = parse(trackBody.extend({ mediaId: z.string().uuid() }), req.body);
    if (b.license === "cc_by" && !b.licenseNote) throw badRequest("attribution_required");
    const [m] = await db.select().from(schema.media).where(and(eq(schema.media.id, b.mediaId), eq(schema.media.ownerId, me(req).id)));
    if (!m || m.kind !== "audio" || m.status !== "ready") throw badRequest("invalid_media");
    // ملف المكتبة يُشغَّل للجميع: يُجعل عاماً
    if (m.isPrivate) await db.update(schema.media).set({ isPrivate: false }).where(eq(schema.media.id, m.id));
    const [t] = await db.insert(MT).values({ ...b, durationMs: m.durationMs ?? 0, createdBy: me(req).id }).returning();
    await adminAudit(req, "music.create", "music_track", t.id, { title: t.title, license: t.license });
    return { track: t };
  });
  app.patch("/admin/music/:id", { preHandler: requirePermission("music.manage") }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(trackBody.partial(), req.body);
    const [before] = await db.select().from(MT).where(eq(MT.id, id));
    if (!before) throw notFound();
    const [t] = await db.update(MT).set(b).where(eq(MT.id, id)).returning();
    await adminAudit(req, "music.update", "music_track", id, b, { title: before.title, active: before.active, license: before.license });
    return { track: t };
  });
  app.delete("/admin/music/:id", { preHandler: requirePermission("music.manage") }, async (req) => {
    const { id } = parse(idParam, req.params);
    // لا يُحذف مقطع استُخدم في ريلز منشورة (يُعطَّل فقط) كي لا تفقد تلك المنشورات صوتها
    const [t] = await db.select().from(MT).where(eq(MT.id, id));
    if (!t) throw notFound();
    const [{ used }] = (await db.execute(sql`SELECT count(*)::int AS used FROM posts WHERE music_track_id = ${id} AND deleted_at IS NULL`)).rows as Array<{ used: number }>;
    // المقاطع المدمجة تُعطَّل فقط (حذفها يعيدها البذر عند التشغيل التالي)
    if (used > 0 || t.srcPath) { await db.update(MT).set({ active: false }).where(eq(MT.id, id)); await adminAudit(req, "music.disable", "music_track", id, { used }); return { ok: true, disabled: true }; }
    await db.delete(MT).where(eq(MT.id, id));
    await adminAudit(req, "music.delete", "music_track", id, null, { title: t.title });
    return { ok: true };
  });

  // سجل المكالمات للإدارة (بدون أي محتوى: الأطراف والنوع والحالة والمدة فقط)
  app.get("/admin/call-log", { preHandler: requirePermission("live.monitor") }, async (req) => {
    const q = parse(z.object({ status: z.enum(["all", "ended", "missed", "declined", "ringing", "active"]).default("all"), media: z.enum(["all", "voice", "video"]).default("all"), userId: z.string().uuid().optional(), days: z.coerce.number().int().min(1).max(90).default(7) }), req.query);
    const CL = schema.calls;
    const rows = await db.select({ c: { id: CL.id, media: CL.media, status: CL.status, endReason: CL.endReason, createdAt: CL.createdAt, startedAt: CL.startedAt, endedAt: CL.endedAt, conversationId: CL.conversationId }, initiator: userCard })
      .from(CL).innerJoin(U, eq(U.id, CL.initiatorId))
      .where(and(q.status === "all" ? undefined : eq(CL.status, q.status), q.media === "all" ? undefined : eq(CL.media, q.media),
        sql`${CL.createdAt} > now() - make_interval(days => ${q.days})`,
        q.userId ? sql`EXISTS (SELECT 1 FROM call_participants p WHERE p.call_id = ${CL.id} AND p.user_id = ${q.userId})` : undefined))
      .orderBy(desc(CL.createdAt)).limit(300);
    const stats = (await db.execute(sql`SELECT status, media, count(*)::int AS n, coalesce(avg(extract(epoch FROM ended_at - started_at)) FILTER (WHERE started_at IS NOT NULL AND ended_at IS NOT NULL), 0)::int AS "avgSec"
      FROM calls WHERE created_at > now() - make_interval(days => ${q.days}) GROUP BY 1, 2`)).rows;
    return { items: rows.map((r) => ({ ...r.c, initiator: r.initiator, durationSec: r.c.startedAt && r.c.endedAt ? Math.round((r.c.endedAt.getTime() - r.c.startedAt.getTime()) / 1000) : 0 })), stats };
  });

  // إدارة الإشعارات: الحالة الفنية والأرقام (بدون محتوى الإشعارات)
  app.get("/admin/notifications/overview", { preHandler: requirePermission("announcements.manage") }, async () => {
    const { firebaseInfo } = await import("../lib/firebase.js");
    const byType = (await db.execute(sql`SELECT type, count(*)::int AS n, count(*) FILTER (WHERE read_at IS NULL)::int AS unread FROM notifications WHERE created_at > now() - interval '7 days' GROUP BY 1 ORDER BY 2 DESC`)).rows;
    const { expoStats } = await import("../lib/expo-push.js");
    const tokens = (await db.execute(sql`SELECT platform, CASE WHEN token LIKE 'ExponentPushToken[%' OR token LIKE 'ExpoPushToken[%' THEN 'expo' ELSE 'native' END AS kind,
      count(*)::int AS n, count(DISTINCT user_id)::int AS users, max(created_at) AS "lastAt" FROM push_tokens GROUP BY 1, 2 ORDER BY 1, 2`)).rows;
    return { byType, tokens, firebase: firebaseInfo(), expo: expoStats() };
  });
  void isNull;
}
