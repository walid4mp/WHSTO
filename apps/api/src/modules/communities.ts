import { webUrl } from "../lib/site.js";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { and, asc, desc, eq, ilike, inArray, isNull, lt, or, sql } from "drizzle-orm";
import crypto from "node:crypto";
import { db, schema } from "../db/index.js";
import { requireAuth, requireVerified, optionalAuth, me } from "../lib/auth.js";
import { parse, idParam, likeEscape } from "../lib/validate.js";
import { badRequest, conflict, forbidden, notFound } from "../lib/errors.js";
import { userCard } from "../lib/social.js";
import { emitToRoom, onSocket } from "../lib/realtime.js";
import { presenceFor } from "../lib/presence.js";
import { rtcToken, rtcRemoveParticipant } from "../lib/rtc.js";
import { notify } from "../lib/notify.js";
import { moderateText } from "../lib/moderation.js";
import { decodeCursor, encodeCursor } from "../lib/pagination.js";
import { mediaView } from "./media.js";
import { hasPermission } from "../lib/rbac.js";
import { notLimited } from "../lib/safety.js";

const CO = schema.communities, CMB = schema.communityMembers, CR = schema.communityRoles, CH = schema.channels, CHM = schema.channelMessages;

/** صلاحيات المجتمع */
export const COMMUNITY_PERMS = ["manage_community", "manage_channels", "manage_roles", "kick_members", "ban_members", "manage_messages", "pin_messages", "create_invites", "send_messages", "connect_voice", "speak", "video", "share_screen", "mention_everyone", "manage_events"] as const;
type Perm = (typeof COMMUNITY_PERMS)[number];
const MEMBER_DEFAULT: Perm[] = ["send_messages", "connect_voice", "speak", "video", "share_screen", "create_invites"];

/** أسماء الأدوار والقنوات والأقسام التي يُنشأ بها المجتمع، بلغة منشئه؛ تبقى قابلة للتعديل كأي اسم آخر */
const DEFAULT_NAMES = {
  ar: { moderator: "مشرف", member: "عضو", announcements: "الإعلانات", general: "عام", lounge: "الاستراحة", gameRoom: "غرفة الألعاب", studyHall: "قاعة الدراسة", stage: "المنصة", info: "معلومات", text: "نصية", voice: "صوتية" },
  en: { moderator: "Moderator", member: "Member", announcements: "announcements", general: "general", lounge: "Lounge", gameRoom: "Game Room", studyHall: "Study Hall", stage: "Stage", info: "Info", text: "Text", voice: "Voice" },
  fr: { moderator: "Modérateur", member: "Membre", announcements: "annonces", general: "général", lounge: "Salon", gameRoom: "Salle de jeux", studyHall: "Salle d'étude", stage: "Scène", info: "Infos", text: "Texte", voice: "Vocal" },
} as const;
const defaultNames = (locale: string) => DEFAULT_NAMES[(locale in DEFAULT_NAMES ? locale : "ar") as keyof typeof DEFAULT_NAMES];

async function membership(communityId: string, uid: string) {
  const [c] = await db.select().from(CO).where(eq(CO.id, communityId));
  if (!c || c.status !== "active") throw notFound("community_not_found");
  const [m] = await db.select({ m: CMB, role: CR }).from(CMB).leftJoin(CR, eq(CR.id, CMB.roleId)).where(and(eq(CMB.communityId, communityId), eq(CMB.userId, uid)));
  const isOwner = c.ownerId === uid;
  const perms = new Set<string>(isOwner ? COMMUNITY_PERMS : m?.m.status === "member" ? (m.role?.permissions ?? MEMBER_DEFAULT) : []);
  return { c, member: m?.m, role: m?.role, isOwner, can: (p: Perm) => perms.has(p) || perms.has("manage_community"), perms: [...perms] };
}
async function requirePerm(communityId: string, uid: string, p: Perm) {
  const ms = await membership(communityId, uid);
  if (!ms.can(p)) throw forbidden("missing_community_permission", p);
  return ms;
}
async function channelAccess(channelId: string, uid: string) {
  const [ch] = await db.select().from(CH).where(eq(CH.id, channelId));
  if (!ch) throw notFound("channel_not_found");
  const ms = await membership(ch.communityId, uid);
  if (ms.member?.status !== "member" && !ms.isOwner) throw forbidden("not_a_member");
  if (ch.allowedRoleIds?.length && !ms.isOwner && !ms.can("manage_channels") && !(ms.member?.roleId && ch.allowedRoleIds.includes(ms.member.roleId))) throw forbidden("channel_restricted");
  return { ch, ms };
}
// تتبع المتواجدين في القنوات الصوتية (في الذاكرة؛ مع Redis adapter يُوزع)
const voicePresence = new Map<string, Map<string, { muted: boolean; video: boolean; screen: boolean }>>();

async function joinMember(communityId: string, uid: string) {
  const [defRole] = await db.select().from(CR).where(and(eq(CR.communityId, communityId), eq(CR.isDefault, true)));
  const ins = await db.insert(CMB).values({ communityId, userId: uid, roleId: defRole?.id }).onConflictDoNothing().returning();
  if (ins.length) await db.update(CO).set({ memberCount: sql`${CO.memberCount} + 1` }).where(eq(CO.id, communityId));
  return ins.length > 0;
}

export default async function communityRoutes(app: FastifyInstance) {
  onSocket((socket, uid) => {
    socket.on("channel:subscribe", async (p: { channelId?: string }) => {
      if (!p?.channelId || !/^[0-9a-f-]{36}$/.test(p.channelId)) return;
      try { await channelAccess(p.channelId, uid); socket.join(`channel:${p.channelId}`); } catch { /* ممنوع */ }
    });
    socket.on("channel:unsubscribe", (p: { channelId?: string }) => { if (p?.channelId) socket.leave(`channel:${p.channelId}`); });
    socket.on("channel:typing", async (p: { channelId?: string }) => {
      if (p?.channelId && socket.rooms.has(`channel:${p.channelId}`)) socket.to(`channel:${p.channelId}`).emit("channel:typing", { channelId: p.channelId, userId: uid });
    });
  });

  app.post("/communities", { preHandler: [requireVerified, notLimited], config: { rateLimit: { max: 10, timeWindow: "1 day" } } }, async (req) => {
    const b = parse(z.object({ name: z.string().trim().min(2).max(80), slug: z.string().regex(/^[a-z0-9-]{3,48}$/), description: z.string().max(1000).default(""), isPrivate: z.boolean().default(false), topics: z.array(z.string().max(32)).max(10).default([]), template: z.enum(["social", "gaming", "study", "creators"]).default("social") }), req.body);
    if ((await moderateText(`${b.name} ${b.description}`)).blocked) throw badRequest("content_policy_violation");
    const uid = me(req).id;
    const n = defaultNames(me(req).locale);
    const c = await db.transaction(async (tx) => {
      const [dup] = await tx.select({ id: CO.id }).from(CO).where(sql`lower(${CO.slug}) = ${b.slug}`);
      if (dup) throw conflict("slug_taken");
      const [c] = await tx.insert(CO).values({ name: b.name, slug: b.slug, description: b.description, isPrivate: b.isPrivate, topics: b.topics, ownerId: uid, memberCount: 1 }).returning();
      const [mod] = await tx.insert(CR).values({ communityId: c.id, name: n.moderator, color: "#4285E8", position: 10, permissions: [...MEMBER_DEFAULT, "kick_members", "ban_members", "manage_messages", "pin_messages", "manage_events", "mention_everyone"] }).returning();
      const [mem] = await tx.insert(CR).values({ communityId: c.id, name: n.member, position: 0, isDefault: true, permissions: MEMBER_DEFAULT }).returning();
      void mod;
      await tx.insert(CMB).values({ communityId: c.id, userId: uid, roleId: mem.id });
      const chans: Array<typeof CH.$inferInsert> = [
        { communityId: c.id, name: n.announcements, type: "announcement", category: n.info, position: 0 },
        { communityId: c.id, name: n.general, type: "text", category: n.text, position: 1 },
        { communityId: c.id, name: n.lounge, type: "voice", purpose: "social", category: n.voice, position: 2 },
      ];
      if (b.template === "gaming") chans.push({ communityId: c.id, name: n.gameRoom, type: "video", purpose: "gaming", category: n.voice, position: 3 });
      if (b.template === "study") chans.push({ communityId: c.id, name: n.studyHall, type: "video", purpose: "study", category: n.voice, position: 3 });
      if (b.template === "creators") chans.push({ communityId: c.id, name: n.stage, type: "stage", purpose: "presentation", category: n.voice, position: 3 });
      await tx.insert(CH).values(chans);
      return c;
    });
    return { community: c };
  });

  app.get("/communities", { preHandler: optionalAuth }, async (req) => {
    const q = parse(z.object({ q: z.string().trim().max(64).optional(), mine: z.enum(["true"]).optional(), topic: z.string().max(32).optional() }), req.query);
    const uid = req.user?.id;
    if (q.mine && uid) {
      const rows = await db.select({ c: CO }).from(CMB).innerJoin(CO, eq(CO.id, CMB.communityId)).where(and(eq(CMB.userId, uid), eq(CMB.status, "member"), eq(CO.status, "active"))).orderBy(CO.name);
      return { items: rows.map((r) => r.c) };
    }
    const rows = await db.select().from(CO).where(and(eq(CO.status, "active"), eq(CO.isPrivate, false),
      q.q ? or(ilike(CO.name, `%${likeEscape(q.q)}%`), ilike(CO.description, `%${likeEscape(q.q)}%`)) : undefined,
      q.topic ? sql`${CO.topics} ? ${q.topic}` : undefined)).orderBy(desc(CO.memberCount)).limit(50);
    return { items: rows };
  });
  app.get("/communities/:id", { preHandler: optionalAuth }, async (req) => {
    const { id } = parse(z.object({ id: z.string().min(3).max(48) }), req.params);
    const [c] = await db.select().from(CO).where(and(/^[0-9a-f-]{36}$/.test(id) ? eq(CO.id, id) : sql`lower(${CO.slug}) = lower(${id})`, eq(CO.status, "active")));
    if (!c) throw notFound();
    const ms = req.user ? await membership(c.id, req.user.id) : null;
    const isMember = ms?.member?.status === "member" || ms?.isOwner;
    if (c.isPrivate && !isMember) return { community: { id: c.id, name: c.name, slug: c.slug, iconUrl: c.iconUrl, isPrivate: true, memberCount: c.memberCount }, membership: { status: ms?.member?.status ?? null } };
    const channels = isMember ? (await db.select().from(CH).where(eq(CH.communityId, c.id)).orderBy(asc(CH.position)))
      .filter((ch) => !ch.allowedRoleIds?.length || ms!.isOwner || ms!.can("manage_channels") || (ms!.member?.roleId && ch.allowedRoleIds.includes(ms!.member.roleId)))
      .map((ch) => ({ ...ch, voice: [...(voicePresence.get(ch.id)?.keys() ?? [])] })) : [];
    const roles = await db.select().from(CR).where(eq(CR.communityId, c.id)).orderBy(desc(CR.position));
    return { community: c, channels, roles, membership: ms ? { status: ms.member?.status ?? null, isOwner: ms.isOwner, roleId: ms.member?.roleId, permissions: ms.perms } : null };
  });
  app.patch("/communities/:id", { preHandler: requireVerified }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ name: z.string().trim().min(2).max(80), description: z.string().max(1000), isPrivate: z.boolean(), topics: z.array(z.string().max(32)).max(10), iconMediaId: z.string().uuid(), bannerMediaId: z.string().uuid() }).partial(), req.body);
    await requirePerm(id, me(req).id, "manage_community");
    const { iconMediaId, bannerMediaId, ...rest } = b;
    const patch: Partial<typeof CO.$inferInsert> = rest;
    for (const [mid, key, v] of [[iconMediaId, "iconUrl", "md"], [bannerMediaId, "bannerUrl", "lg"]] as const) if (mid) {
      const [m] = await db.select().from(schema.media).where(and(eq(schema.media.id, mid), eq(schema.media.ownerId, me(req).id), eq(schema.media.kind, "image")));
      if (!m) throw badRequest("invalid_media");
      patch[key] = mediaView(m).urls[v];
    }
    const [c] = await db.update(CO).set(patch).where(eq(CO.id, id)).returning();
    return { community: c };
  });
  app.delete("/communities/:id", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const ms = await membership(id, me(req).id);
    if (!ms.isOwner && !hasPermission(me(req).adminRole, "content.moderate")) throw forbidden();
    await db.update(CO).set({ status: "deleted" }).where(eq(CO.id, id));
    return { ok: true };
  });

  // العضوية والدعوات
  app.post("/communities/:id/join", { preHandler: requireVerified }, async (req) => {
    const { id } = parse(idParam, req.params);
    const ms = await membership(id, me(req).id);
    if (ms.member?.status === "banned") throw forbidden("banned");
    if (ms.member) return { status: ms.member.status };
    if (ms.c.isPrivate) {
      await db.insert(CMB).values({ communityId: id, userId: me(req).id, status: "pending" }).onConflictDoNothing();
      await notify({ userId: ms.c.ownerId, type: "announcement", actorId: me(req).id, entityType: "community", entityId: id, data: { joinRequest: true } });
      return { status: "pending" };
    }
    await joinMember(id, me(req).id);
    return { status: "member" };
  });
  app.post("/communities/:id/leave", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const ms = await membership(id, me(req).id);
    if (ms.isOwner) throw badRequest("owner_cannot_leave");
    const del = await db.delete(CMB).where(and(eq(CMB.communityId, id), eq(CMB.userId, me(req).id), eq(CMB.status, "member"))).returning();
    if (del.length) await db.update(CO).set({ memberCount: sql`greatest(${CO.memberCount} - 1, 0)` }).where(eq(CO.id, id));
    return { ok: true };
  });
  app.post("/communities/:id/invites", { preHandler: requireVerified }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ maxUses: z.number().int().min(1).max(1000).optional(), expiresInHours: z.number().int().min(1).max(720).default(168) }), req.body ?? {});
    await requirePerm(id, me(req).id, "create_invites");
    const code = crypto.randomBytes(6).toString("base64url");
    const [inv] = await db.insert(schema.communityInvites).values({ code, communityId: id, createdBy: me(req).id, maxUses: b.maxUses, expiresAt: new Date(Date.now() + b.expiresInHours * 3600_000) }).returning();
    return { invite: { ...inv, url: webUrl(`/invite/${code}`) } };
  });
  app.post("/invites/:code/accept", { preHandler: requireVerified }, async (req) => {
    const { code } = parse(z.object({ code: z.string().min(4).max(16) }), req.params);
    const uid = me(req).id;
    const cid = await db.transaction(async (tx) => {
      const [inv] = await tx.select().from(schema.communityInvites).where(eq(schema.communityInvites.code, code)).for("update");
      if (!inv || (inv.expiresAt && inv.expiresAt < new Date()) || (inv.maxUses && inv.uses >= inv.maxUses)) throw notFound("invite_invalid");
      await tx.update(schema.communityInvites).set({ uses: inv.uses + 1 }).where(eq(schema.communityInvites.code, code));
      return inv.communityId;
    });
    const ms = await membership(cid, uid);
    if (ms.member?.status === "banned") throw forbidden("banned");
    if (ms.member?.status === "pending") {
      await db.update(CMB).set({ status: "member" }).where(and(eq(CMB.communityId, cid), eq(CMB.userId, uid)));
      await db.update(CO).set({ memberCount: sql`${CO.memberCount} + 1` }).where(eq(CO.id, cid));
    } else await joinMember(cid, uid);
    return { communityId: cid };
  });
  app.get("/communities/:id/members", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const { status } = parse(z.object({ status: z.enum(["member", "pending", "banned"]).default("member") }), req.query);
    const ms = await membership(id, me(req).id);
    if (!ms.member && !ms.isOwner) throw forbidden();
    if (status !== "member" && !ms.can("kick_members")) throw forbidden();
    const rows = await db.select({ ...userCard, roleId: CMB.roleId, nickname: CMB.nickname, joinedAt: CMB.joinedAt }).from(CMB).innerJoin(schema.users, eq(schema.users.id, CMB.userId))
      .where(and(eq(CMB.communityId, id), eq(CMB.status, status))).orderBy(CMB.joinedAt).limit(1000);
    const pres = await presenceFor(me(req).id, rows.map((r) => r.id));
    return { items: rows.map((r) => ({ ...r, online: pres.get(r.id)?.online ?? null, isOwner: r.id === ms.c.ownerId })) };
  });
  app.post("/communities/:id/members/:userId/:action", { preHandler: requireVerified }, async (req) => {
    const { id, userId, action } = parse(z.object({ id: z.string().uuid(), userId: z.string().uuid(), action: z.enum(["approve", "kick", "ban", "unban", "set_role"]) }), req.params);
    const { roleId } = parse(z.object({ roleId: z.string().uuid().nullable().optional() }), req.body ?? {});
    const ms = await membership(id, me(req).id);
    if (userId === ms.c.ownerId) throw forbidden("cannot_target_owner");
    const need: Perm = action === "set_role" ? "manage_roles" : action === "kick" || action === "approve" ? "kick_members" : "ban_members";
    if (!ms.can(need)) throw forbidden("missing_community_permission", need);
    if (action === "approve") {
      const r = await db.update(CMB).set({ status: "member" }).where(and(eq(CMB.communityId, id), eq(CMB.userId, userId), eq(CMB.status, "pending"))).returning();
      if (r.length) await db.update(CO).set({ memberCount: sql`${CO.memberCount} + 1` }).where(eq(CO.id, id));
    } else if (action === "kick") {
      const r = await db.delete(CMB).where(and(eq(CMB.communityId, id), eq(CMB.userId, userId), eq(CMB.status, "member"))).returning();
      if (r.length) await db.update(CO).set({ memberCount: sql`greatest(${CO.memberCount} - 1, 0)` }).where(eq(CO.id, id));
    } else if (action === "ban") {
      const [prev] = await db.select().from(CMB).where(and(eq(CMB.communityId, id), eq(CMB.userId, userId)));
      await db.insert(CMB).values({ communityId: id, userId, status: "banned" }).onConflictDoUpdate({ target: [CMB.communityId, CMB.userId], set: { status: "banned" } });
      if (prev?.status === "member") await db.update(CO).set({ memberCount: sql`greatest(${CO.memberCount} - 1, 0)` }).where(eq(CO.id, id));
    } else if (action === "unban") {
      await db.delete(CMB).where(and(eq(CMB.communityId, id), eq(CMB.userId, userId), eq(CMB.status, "banned")));
    } else {
      if (roleId) { const [r] = await db.select().from(CR).where(and(eq(CR.id, roleId), eq(CR.communityId, id))); if (!r) throw badRequest("invalid_role"); }
      await db.update(CMB).set({ roleId: roleId ?? null }).where(and(eq(CMB.communityId, id), eq(CMB.userId, userId)));
    }
    return { ok: true };
  });

  // الأدوار والقنوات
  app.post("/communities/:id/roles", { preHandler: requireVerified }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ name: z.string().trim().min(1).max(40), color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(), permissions: z.array(z.enum(COMMUNITY_PERMS)).max(COMMUNITY_PERMS.length), position: z.number().int().min(0).max(100).default(5) }), req.body);
    const ms = await requirePerm(id, me(req).id, "manage_roles");
    if (!ms.isOwner && b.permissions.includes("manage_community")) throw forbidden();
    const [r] = await db.insert(CR).values({ ...b, communityId: id }).returning();
    return { role: r };
  });
  app.patch("/communities/:id/roles/:roleId", { preHandler: requireVerified }, async (req) => {
    const { id, roleId } = parse(z.object({ id: z.string().uuid(), roleId: z.string().uuid() }), req.params);
    const b = parse(z.object({ name: z.string().trim().min(1).max(40), color: z.string().regex(/^#[0-9a-fA-F]{6}$/), permissions: z.array(z.enum(COMMUNITY_PERMS)), position: z.number().int().min(0).max(100) }).partial(), req.body);
    const ms = await requirePerm(id, me(req).id, "manage_roles");
    if (!ms.isOwner && b.permissions?.includes("manage_community")) throw forbidden();
    const [r] = await db.update(CR).set(b).where(and(eq(CR.id, roleId), eq(CR.communityId, id))).returning();
    if (!r) throw notFound();
    return { role: r };
  });
  app.post("/communities/:id/channels", { preHandler: requireVerified }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ name: z.string().trim().min(1).max(60), type: z.enum(["text", "voice", "video", "stage", "announcement"]), purpose: z.enum(["general", "gaming", "study", "social", "presentation"]).default("general"), category: z.string().max(40).optional(), topic: z.string().max(300).optional(), allowedRoleIds: z.array(z.string().uuid()).max(20).optional(), userLimit: z.number().int().min(2).max(99).optional() }), req.body);
    await requirePerm(id, me(req).id, "manage_channels");
    const [{ n }] = (await db.execute(sql`SELECT count(*)::int AS n FROM channels WHERE community_id = ${id}`)).rows as Array<{ n: number }>;
    if (n >= 200) throw badRequest("too_many_channels");
    const [ch] = await db.insert(CH).values({ ...b, communityId: id, position: n }).returning();
    return { channel: ch };
  });
  app.patch("/channels/:id", { preHandler: requireVerified }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ name: z.string().trim().min(1).max(60), topic: z.string().max(300).nullable(), category: z.string().max(40).nullable(), position: z.number().int().min(0), allowedRoleIds: z.array(z.string().uuid()).nullable(), userLimit: z.number().int().min(2).max(99).nullable() }).partial(), req.body);
    const [ch] = await db.select().from(CH).where(eq(CH.id, id));
    if (!ch) throw notFound();
    await requirePerm(ch.communityId, me(req).id, "manage_channels");
    const [u] = await db.update(CH).set(b).where(eq(CH.id, id)).returning();
    return { channel: u };
  });
  app.delete("/channels/:id", { preHandler: requireVerified }, async (req) => {
    const { id } = parse(idParam, req.params);
    const [ch] = await db.select().from(CH).where(eq(CH.id, id));
    if (!ch) throw notFound();
    await requirePerm(ch.communityId, me(req).id, "manage_channels");
    await db.delete(CH).where(eq(CH.id, id));
    return { ok: true };
  });

  // رسائل القنوات النصية
  app.get("/channels/:id/messages", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const q = parse(z.object({ cursor: z.string().optional(), limit: z.coerce.number().min(1).max(100).default(50), pinned: z.enum(["true"]).optional() }), req.query);
    await channelAccess(id, me(req).id);
    const c = decodeCursor(q.cursor);
    const rows = await db.select({ m: CHM, author: userCard, media: schema.media }).from(CHM).innerJoin(schema.users, eq(schema.users.id, CHM.authorId)).leftJoin(schema.media, eq(schema.media.id, CHM.mediaId))
      .where(and(eq(CHM.channelId, id), isNull(CHM.deletedAt), q.pinned ? eq(CHM.pinned, true) : undefined, c ? or(lt(CHM.createdAt, c.date), and(eq(CHM.createdAt, c.date), lt(CHM.id, c.id))) : undefined))
      .orderBy(desc(CHM.createdAt), desc(CHM.id)).limit(q.limit + 1);
    const items = rows.slice(0, q.limit);
    const last = items[items.length - 1];
    return { items: items.map((r) => ({ ...r.m, author: r.author, media: r.media ? mediaView(r.media) : null })), nextCursor: rows.length > q.limit && last ? encodeCursor(last.m.createdAt, last.m.id) : null };
  });
  app.post("/channels/:id/messages", { preHandler: [requireVerified, notLimited], config: { rateLimit: { max: 60, timeWindow: "1 minute" } } }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ body: z.string().trim().max(4000).optional(), mediaId: z.string().uuid().optional(), replyToId: z.string().uuid().optional() }).refine((v) => v.body || v.mediaId, "empty"), req.body);
    const { ch, ms } = await channelAccess(id, me(req).id);
    if (!["text", "announcement"].includes(ch.type)) throw badRequest("not_a_text_channel");
    if (ch.type === "announcement" ? !ms.can("manage_channels") && !ms.can("mention_everyone") : !ms.can("send_messages")) throw forbidden("cannot_send");
    if (b.body && (await moderateText(b.body)).blocked) throw badRequest("content_policy_violation");
    if (b.mediaId) { const [m] = await db.select().from(schema.media).where(and(eq(schema.media.id, b.mediaId), eq(schema.media.ownerId, me(req).id))); if (!m) throw badRequest("invalid_media"); }
    const [m] = await db.insert(CHM).values({ channelId: id, authorId: me(req).id, body: b.body, mediaId: b.mediaId, replyToId: b.replyToId }).returning();
    const [author] = await db.select(userCard).from(schema.users).where(eq(schema.users.id, me(req).id));
    const payload = { ...m, author };
    emitToRoom(`channel:${id}`, "channel:message", payload);
    if (b.body?.includes("@everyone") && ms.can("mention_everyone")) {
      const members = await db.select({ id: CMB.userId }).from(CMB).where(and(eq(CMB.communityId, ch.communityId), eq(CMB.status, "member"))).limit(5000);
      for (const mm of members) await notify({ userId: mm.id, type: "mention", actorId: me(req).id, entityType: "channel", entityId: id });
    }
    return { message: payload };
  });
  app.patch("/channel-messages/:id", { preHandler: requireVerified }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ body: z.string().trim().min(1).max(4000).optional(), pinned: z.boolean().optional() }), req.body);
    const [m] = await db.select().from(CHM).where(eq(CHM.id, id));
    if (!m || m.deletedAt) throw notFound();
    const { ch, ms } = await channelAccess(m.channelId, me(req).id);
    if (b.body !== undefined && m.authorId !== me(req).id) throw forbidden();
    if (b.pinned !== undefined && !ms.can("pin_messages")) throw forbidden();
    const [u] = await db.update(CHM).set({ ...(b.body ? { body: b.body, editedAt: new Date() } : {}), ...(b.pinned !== undefined ? { pinned: b.pinned } : {}) }).where(eq(CHM.id, id)).returning();
    emitToRoom(`channel:${ch.id}`, "channel:message-updated", u);
    return { message: u };
  });
  app.delete("/channel-messages/:id", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const [m] = await db.select().from(CHM).where(eq(CHM.id, id));
    if (!m) throw notFound();
    const { ch, ms } = await channelAccess(m.channelId, me(req).id);
    if (m.authorId !== me(req).id && !ms.can("manage_messages")) throw forbidden();
    await db.update(CHM).set({ deletedAt: new Date() }).where(eq(CHM.id, id));
    emitToRoom(`channel:${ch.id}`, "channel:message-deleted", { id });
    return { ok: true };
  });

  // الغرف الصوتية/المرئية ومشاركة الشاشة (LiveKit)
  app.post("/channels/:id/voice/join", { preHandler: requireVerified }, async (req) => {
    const { id } = parse(idParam, req.params);
    const { ch, ms } = await channelAccess(id, me(req).id);
    if (!["voice", "video", "stage"].includes(ch.type)) throw badRequest("not_a_voice_channel");
    if (!ms.can("connect_voice")) throw forbidden("cannot_connect");
    const present = voicePresence.get(id) ?? new Map();
    if (ch.userLimit && present.size >= ch.userLimit && !present.has(me(req).id)) throw forbidden("room_full");
    // في قنوات Stage يتحدث المشرفون فقط افتراضياً
    const canSpeak = ch.type === "stage" ? ms.can("manage_events") || ms.isOwner : ms.can("speak");
    const rtc = await rtcToken({ identity: me(req).id, name: me(req).username, room: `channel_${id}`, canPublish: canSpeak, canScreenShare: ms.can("share_screen") });
    present.set(me(req).id, { muted: false, video: false, screen: false });
    voicePresence.set(id, present);
    emitToRoom(`channel:${id}`, "voice:state", { channelId: id, participants: [...present.entries()].map(([userId, s]) => ({ userId, ...s })) });
    return { rtc, canSpeak, canScreenShare: ms.can("share_screen") };
  });
  app.post("/channels/:id/voice/state", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const b = parse(z.object({ muted: z.boolean(), video: z.boolean(), screen: z.boolean() }).partial(), req.body);
    const present = voicePresence.get(id);
    const cur = present?.get(me(req).id);
    if (!present || !cur) throw badRequest("not_in_room");
    present.set(me(req).id, { ...cur, ...b });
    emitToRoom(`channel:${id}`, "voice:state", { channelId: id, participants: [...present.entries()].map(([userId, s]) => ({ userId, ...s })) });
    return { ok: true };
  });
  app.post("/channels/:id/voice/leave", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const present = voicePresence.get(id);
    present?.delete(me(req).id);
    emitToRoom(`channel:${id}`, "voice:state", { channelId: id, participants: [...(present?.entries() ?? [])].map(([userId, s]) => ({ userId, ...s })) });
    return { ok: true };
  });
  app.post("/channels/:id/voice/kick/:userId", { preHandler: requireAuth }, async (req) => {
    const { id, userId } = parse(z.object({ id: z.string().uuid(), userId: z.string().uuid() }), req.params);
    const { ms } = await channelAccess(id, me(req).id);
    if (!ms.can("kick_members")) throw forbidden();
    voicePresence.get(id)?.delete(userId);
    await rtcRemoveParticipant(`channel_${id}`, userId);
    return { ok: true };
  });

  // الفعاليات (للمجتمعات ومجموعات الأصدقاء)
  app.post("/events", { preHandler: requireVerified }, async (req) => {
    const b = parse(z.object({ communityId: z.string().uuid().optional(), friendGroupId: z.string().uuid().optional(), channelId: z.string().uuid().optional(), title: z.string().trim().min(2).max(120), description: z.string().max(2000).default(""), startsAt: z.string().datetime(), endsAt: z.string().datetime().optional() }).refine((v) => !!v.communityId !== !!v.friendGroupId, "community_or_group"), req.body);
    if (b.communityId) await requirePerm(b.communityId, me(req).id, "manage_events");
    if (b.friendGroupId) { const [g] = await db.select().from(schema.friendGroups).where(and(eq(schema.friendGroups.id, b.friendGroupId), eq(schema.friendGroups.ownerId, me(req).id))); if (!g) throw forbidden(); }
    if (new Date(b.startsAt) < new Date()) throw badRequest("invalid_date");
    const [e] = await db.insert(schema.communityEvents).values({ ...b, creatorId: me(req).id, startsAt: new Date(b.startsAt), endsAt: b.endsAt ? new Date(b.endsAt) : null }).returning();
    const audience = b.communityId ? await db.select({ id: CMB.userId }).from(CMB).where(and(eq(CMB.communityId, b.communityId), eq(CMB.status, "member"))).limit(5000)
      : await db.select({ id: schema.friendGroupMembers.userId }).from(schema.friendGroupMembers).where(eq(schema.friendGroupMembers.groupId, b.friendGroupId!));
    for (const a of audience) await notify({ userId: a.id, type: "announcement", actorId: me(req).id, entityType: "event", entityId: e.id, data: { title: e.title, startsAt: e.startsAt } });
    return { event: e };
  });
  app.get("/events", { preHandler: requireAuth }, async (req) => {
    const uid = me(req).id;
    const rows = await db.execute(sql`
      SELECT e.*, (SELECT status FROM event_rsvps r WHERE r.event_id = e.id AND r.user_id = ${uid}) AS "myRsvp",
        (SELECT count(*)::int FROM event_rsvps r WHERE r.event_id = e.id AND r.status = 'going') AS going
      FROM community_events e
      WHERE e.starts_at > now() - interval '1 day' AND (
        e.community_id IN (SELECT community_id FROM community_members WHERE user_id = ${uid} AND status = 'member')
        OR e.friend_group_id IN (SELECT group_id FROM friend_group_members WHERE user_id = ${uid}) OR e.creator_id = ${uid})
      ORDER BY e.starts_at LIMIT 100`);
    return { items: rows.rows };
  });
  app.post("/events/:id/rsvp", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const { status } = parse(z.object({ status: z.enum(["going", "interested", "no"]) }), req.body);
    const [e] = await db.select().from(schema.communityEvents).where(eq(schema.communityEvents.id, id));
    if (!e) throw notFound();
    if (e.communityId) { const ms = await membership(e.communityId, me(req).id); if (ms.member?.status !== "member" && !ms.isOwner) throw forbidden(); }
    else if (e.friendGroupId && e.creatorId !== me(req).id) { const [m] = await db.select().from(schema.friendGroupMembers).where(and(eq(schema.friendGroupMembers.groupId, e.friendGroupId), eq(schema.friendGroupMembers.userId, me(req).id))); if (!m) throw forbidden(); }
    await db.insert(schema.eventRsvps).values({ eventId: id, userId: me(req).id, status }).onConflictDoUpdate({ target: [schema.eventRsvps.eventId, schema.eventRsvps.userId], set: { status } });
    return { ok: true };
  });
}
