import { hasBoost, shownStats, social } from "../lib/social-settings.js";
import { suggestPeople } from "./discovery.js";
import type { FastifyInstance } from "fastify";
import { MESSAGE_TONES, NOTIFICATION_TONES, RINGTONES } from "../lib/tones.js";
import { z } from "zod";
import { and, desc, eq, gt, ilike, inArray, lt, ne, notInArray, or, sql } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { requireAuth, requireVerified, optionalAuth, me } from "../lib/auth.js";
import { parse, idParam, zUsername, zLocale, likeEscape } from "../lib/validate.js";
import { AppError, badRequest, conflict, forbidden, notFound } from "../lib/errors.js";
import { areFriends, isBlockedEither, isFollowing, pair, userCard } from "../lib/social.js";
import { notify } from "../lib/notify.js";
import { decodeCursor, encodeCursor, pageQuery } from "../lib/pagination.js";
import { isPresent } from "../lib/realtime.js";
import { presenceFor } from "../lib/presence.js";
import { publicMediaUrl } from "../lib/storage.js";
import { BG_KINDS, BG_PRESETS, activePerks, effectiveDecor, perkSummary, tierAllowed } from "../lib/profile-perks.js";
import type { ProfileBg } from "../db/schema.js";
import { notifyAvatar } from "../lib/avatarWatch.js";
import { notLimited } from "../lib/safety.js";

const U = schema.users, F = schema.follows, FR = schema.friendships;

async function getUserBy(where: ReturnType<typeof eq> | ReturnType<typeof sql>) {
  const [u] = await db.select().from(U).where(and(where, ne(U.status, "deleted"))).limit(1);
  return u;
}

async function profileView(u: typeof U.$inferSelect, viewerId: string | null) {
  const policy = await social("stats.policy");
  const own = viewerId === u.id;
  let rel = { following: false, followRequested: false, followsYou: false, friendStatus: "none" as string, blockedByYou: false, closeFriend: false, restrictedByYou: false, mutedByYou: null as null | { posts: boolean; stories: boolean } };
  if (viewerId && !own) {
    const [[f], [fb], [fr], [bl], [cf], [rs], [mu]] = await Promise.all([
      db.select({ s: F.status }).from(F).where(and(eq(F.followerId, viewerId), eq(F.followeeId, u.id))),
      db.select({ s: F.status }).from(F).where(and(eq(F.followerId, u.id), eq(F.followeeId, viewerId), eq(F.status, "accepted"))),
      db.select().from(FR).where(and(eq(FR.userA, pair(viewerId, u.id)[0]), eq(FR.userB, pair(viewerId, u.id)[1]))),
      db.select({ x: sql`1` }).from(schema.blocks).where(and(eq(schema.blocks.blockerId, viewerId), eq(schema.blocks.blockedId, u.id))),
      db.select({ x: sql`1` }).from(schema.closeFriends).where(and(eq(schema.closeFriends.userId, viewerId), eq(schema.closeFriends.friendId, u.id))),
      db.select({ x: sql`1` }).from(schema.restricts).where(and(eq(schema.restricts.userId, viewerId), eq(schema.restricts.restrictedId, u.id))),
      db.select({ posts: schema.mutes.mutePosts, stories: schema.mutes.muteStories }).from(schema.mutes).where(and(eq(schema.mutes.userId, viewerId), eq(schema.mutes.mutedId, u.id))),
    ]);
    rel = {
      following: f?.s === "accepted", followRequested: f?.s === "pending", followsYou: !!fb,
      friendStatus: !fr ? "none" : fr.status === "accepted" ? "friends" : fr.requestedBy === viewerId ? "request_sent" : "request_received",
      blockedByYou: !!bl, closeFriend: !!cf, restrictedByYou: !!rs, mutedByYou: mu ? { posts: mu.posts, stories: mu.stories } : null,
    };
  }
  const [settings] = await db.select({ showOnline: schema.userSettings.showOnline, showLastSeen: schema.userSettings.showLastSeen }).from(schema.userSettings).where(eq(schema.userSettings.userId, u.id));
  const canSeeContent = own || !u.isPrivate || rel.following;
  // حالة العلاقة العاطفية تظهر فقط بموافقة الطرفين
  const [love] = await db.select().from(schema.relationships).where(and(
    or(eq(schema.relationships.userA, u.id), eq(schema.relationships.userB, u.id)), eq(schema.relationships.status, "active"),
    eq(schema.relationships.publicConsentA, true), eq(schema.relationships.publicConsentB, true))).limit(1);
  let partner = null;
  if (love) {
    const pid = love.userA === u.id ? love.userB : love.userA;
    [partner] = await db.select(userCard).from(U).where(eq(U.id, pid));
  }
  // الزينة المتحركة تُعرض فقط ما دامت صلاحية المدير فعّالة (حتى قبل أن تزيلها المهمة الدورية)
  const perkSum = await perkSummary(u.id);
  const decor = effectiveDecor(u, perkSum);
  // الحالة كما يحق للمشاهد رؤيتها (الخصوصية، الحظر، إعداد الإدارة)؛ صاحب الحساب يرى حالته
  const pres = viewerId && !own ? (await presenceFor(viewerId, [u.id])).get(u.id) : null;
  return {
    id: u.id, username: u.username, displayName: u.displayName, bio: u.bio, avatarUrl: u.avatarUrl, coverUrl: u.coverUrl,
    avatarAnimUrl: decor.avatarAnimUrl, profileBg: decor.profileBg, location: u.location,
    profileViews: own || u.showProfileViews ? u.profileViews : null,
    ...(own ? { showProfileViews: u.showProfileViews, perks: perkSum } : {}),
    website: u.website, plan: u.planKey && u.planUntil && u.planUntil > new Date() ? u.planKey : null, verifiedType: u.verifiedType, verifiedAt: u.verifiedType ? u.verifiedAt : null, verifiedUntil: u.verifiedType ? u.verifiedUntil : null, isVip: u.isVip, isPrivate: u.isPrivate, ...shownStats(u), statsAdjusted: policy.discloseAdjusted && hasBoost(u) ? true : undefined, createdAt: u.createdAt,
    online: pres ? pres.online : settings?.showOnline !== false ? isPresent(u.id) : null,
    lastSeenAt: pres ? pres.lastSeenAt : settings?.showLastSeen !== false ? u.lastSeenAt : null,
    relationship: partner ? { partner, since: love!.since } : null,
    canSeeContent, ...rel, isSelf: own,
  };
}

async function setFollowCounts(followerId: string, followeeId: string, delta: number) {
  await db.update(U).set({ followingCount: sql`greatest(${U.followingCount} + ${delta}, 0)` }).where(eq(U.id, followerId));
  await db.update(U).set({ followerCount: sql`greatest(${U.followerCount} + ${delta}, 0)` }).where(eq(U.id, followeeId));
}

export async function removeFollow(followerId: string, followeeId: string) {
  const del = await db.delete(F).where(and(eq(F.followerId, followerId), eq(F.followeeId, followeeId))).returning();
  if (del[0]?.status === "accepted") await setFollowCounts(followerId, followeeId, -1);
}

/** الإعدادات كما يراها صاحبها: بلا تجزئة رمز القفل ولا عدّاد محاولاته */
function publicSettings(s: typeof schema.userSettings.$inferSelect | undefined) {
  if (!s) return s;
  const { chatLockHash, chatLockFails: _f, chatLockUntil: _u, ...rest } = s;
  return { ...rest, chatLockEnabled: !!chatLockHash };
}

/**
 * تسجيل زيارة ملف شخصي: سطر واحد لكل زائر في اليوم (التكرار يحدّث وقت آخر زيارة فقط).
 * يعيد true إن كانت أول زيارة اليوم (فتُحتسب مشاهدة ويُرسل إشعار إن سمح الطرفان).
 */
async function recordVisit(ownerId: string, viewerId: string) {
  const S = schema.userSettings;
  const sets = await db.select({ uid: S.userId, on: S.profileVisits }).from(S).where(inArray(S.userId, [ownerId, viewerId]));
  const on = (id: string) => sets.find((x) => x.uid === id)?.on ?? true;
  const viewerOn = on(viewerId);
  const day = new Date().toISOString().slice(0, 10);
  const r = await db.execute(sql`
    INSERT INTO profile_view_log (user_id, viewer_id, day, seen_at, hidden) VALUES (${ownerId}, ${viewerId}, ${day}, now(), ${!viewerOn})
    ON CONFLICT (user_id, viewer_id, day) DO UPDATE SET seen_at = now(), hidden = EXCLUDED.hidden
    RETURNING (xmax = 0) AS inserted`);
  const inserted = !!(r.rows[0] as { inserted?: boolean } | undefined)?.inserted;
  if (!inserted) return false;
  await db.update(U).set({ profileViews: sql`${U.profileViews} + 1` }).where(eq(U.id, ownerId));
  if (viewerOn && on(ownerId)) void notify({ userId: ownerId, type: "profile_visit", actorId: viewerId, entityType: "user", entityId: viewerId }).catch(() => {});
  return true;
}

export default async function userRoutes(app: FastifyInstance) {
  app.get("/users/:username", { preHandler: optionalAuth }, async (req) => {
    const { username } = parse(z.object({ username: z.string().min(1).max(40) }), req.params);
    const u = /^[0-9a-f-]{36}$/.test(username) ? await getUserBy(eq(U.id, username)) : await getUserBy(sql`lower(${U.username}) = lower(${username})`);
    if (!u || u.status === "banned") throw notFound("user_not_found");
    if (req.user && req.user.id !== u.id && (await isBlockedEither(req.user.id, u.id))) {
      const [b] = await db.select({ x: sql`1` }).from(schema.blocks).where(and(eq(schema.blocks.blockerId, req.user.id), eq(schema.blocks.blockedId, u.id)));
      if (!b) throw notFound("user_not_found");
    }
    // مشاهدات الملف الشخصي: زائر واحد يُحسب مرة في اليوم، ولا تُحسب زيارة صاحب الحساب
    if (req.user && req.user.id !== u.id && (await recordVisit(u.id, req.user.id))) u.profileViews += 1;
    return { profile: await profileView(u, req.user?.id ?? null) };
  });

  /* ───────── حول الحساب: تاريخ الإنشاء (ثابت ودائم الظهور) وبلد الإنشاء (ثابت، ويمكن لصاحبه إخفاؤه) ───────── */
  app.get("/users/:username/about", { preHandler: optionalAuth }, async (req) => {
    const { username } = parse(z.object({ username: z.string().min(1).max(40) }), req.params);
    const u = /^[0-9a-f-]{36}$/.test(username) ? await getUserBy(eq(U.id, username)) : await getUserBy(sql`lower(${U.username}) = lower(${username})`);
    if (!u || u.status === "banned" || u.status === "deleted") throw notFound("user_not_found");
    if (req.user && req.user.id !== u.id && (await isBlockedEither(req.user.id, u.id))) throw notFound("user_not_found");
    const own = req.user?.id === u.id;
    const [s] = await db.select({ hide: schema.userSettings.hideSignupCountry }).from(schema.userSettings).where(eq(schema.userSettings.userId, u.id));
    const hidden = !!s?.hide;
    return {
      about: {
        username: u.username, displayName: u.displayName, avatarUrl: u.avatarUrl, verifiedType: u.verifiedType,
        createdAt: u.createdAt,
        // المخفي لا يُرسل أصلاً لغير صاحبه (لا يكفي إخفاؤه في الواجهة)
        signupCountry: own || !hidden ? u.signupCountry : null,
        countryHidden: hidden,
        own,
      },
    };
  });

  /* ───────── زوار ملفي الشخصي (آخر 30 يوماً) ───────── */
  app.get("/me/profile-visitors", { preHandler: requireAuth }, async (req) => {
    const uid = me(req).id;
    const q = parse(z.object({ limit: z.coerce.number().int().min(1).max(50).default(30), before: z.string().datetime().optional() }), req.query);
    const [s] = await db.select({ on: schema.userSettings.profileVisits }).from(schema.userSettings).where(eq(schema.userSettings.userId, uid));
    const enabled = s?.on ?? true;
    const [{ total }] = (await db.execute(sql`SELECT count(*)::int AS total FROM profile_view_log WHERE user_id = ${uid} AND day >= current_date - 30`)).rows as Array<{ total: number }>;
    if (!enabled) return { enabled, total, items: [], nextBefore: null };
    // آخر زيارة لكل زائر، بلا المحظورين في أي اتجاه وبلا من أوقف سجل زياراته
    const rows = (await db.execute(sql`
      SELECT DISTINCT ON (v.viewer_id) v.viewer_id AS "id", v.seen_at AS "seenAt",
        u.username, u.display_name AS "displayName", u.avatar_url AS "avatarUrl", u.verified_type AS "verifiedType", u.is_vip AS "isVip", u.level,
        CASE WHEN u.plan_until > now() THEN u.plan_key END AS "planKey"
      FROM profile_view_log v JOIN users u ON u.id = v.viewer_id
      LEFT JOIN user_settings vs ON vs.user_id = v.viewer_id
      WHERE v.user_id = ${uid} AND v.hidden = false AND coalesce(vs.profile_visits, true) AND u.status = 'active'
        AND v.seen_at > now() - interval '30 days'
        AND NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker_id = ${uid} AND b.blocked_id = v.viewer_id) OR (b.blocker_id = v.viewer_id AND b.blocked_id = ${uid}))
      ORDER BY v.viewer_id, v.seen_at DESC`)).rows as Array<{ id: string; seenAt: string | Date }>;
    const sorted = rows.map((r) => ({ ...r, seenAt: new Date(r.seenAt).toISOString() }))
      .filter((r) => !q.before || r.seenAt < q.before)
      .sort((a, b) => (a.seenAt < b.seenAt ? 1 : -1));
    const items = sorted.slice(0, q.limit);
    return { enabled, total, items, nextBefore: sorted.length > q.limit ? items[items.length - 1].seenAt : null };
  });

  /* ───────── الزينة المتحركة (بصلاحية من الإدارة فقط) ───────── */
  app.get("/me/perks", { preHandler: requireAuth }, async (req) => {
    const rows = await activePerks(me(req).id);
    return {
      perks: await perkSummary(me(req).id),
      grants: rows.map((r) => ({ id: r.id, perk: r.perk, kinds: r.kinds, expiresAt: r.expiresAt, createdAt: r.createdAt })),
      presets: BG_PRESETS, kinds: BG_KINDS,
    };
  });

  app.put("/me/profile-background", { preHandler: requireVerified }, async (req) => {
    const b = parse(z.object({
      kind: z.enum(BG_KINDS), preset: z.string().max(32).optional(), mediaId: z.string().uuid().optional(),
    }), req.body);
    const uid = me(req).id;
    const sum = await perkSummary(uid);
    if (!sum.backgroundKinds.includes(b.kind)) throw new AppError(403, "perk_required", undefined, { perk: "animated_background", kind: b.kind });
    const [u] = await db.select().from(U).where(eq(U.id, uid));
    let bg: ProfileBg;
    if (b.kind === "video" || b.kind === "animated_image") {
      if (!b.mediaId) throw badRequest("media_required");
      const [m] = await db.select().from(schema.media).where(and(eq(schema.media.id, b.mediaId), eq(schema.media.ownerId, uid)));
      if (!m || m.isPrivate || m.purpose !== "profile_bg") throw badRequest("invalid_media");
      if (m.status !== "ready") throw conflict("media_not_ready");
      if (b.kind === "video" && m.kind !== "video") throw badRequest("invalid_media");
      if (b.kind === "animated_image" && (m.kind !== "image" || !m.variants?.anim)) throw badRequest("invalid_media");
      bg = b.kind === "video"
        ? { kind: "video", mediaId: m.id, url: publicMediaUrl(m.id, m.variants?.mp4 ? "mp4" : "original"), poster: m.variants?.poster ? publicMediaUrl(m.id, "poster") : undefined }
        : { kind: "animated_image", mediaId: m.id, url: publicMediaUrl(m.id, "anim"), poster: publicMediaUrl(m.id, "still") };
    } else {
      const list = BG_PRESETS[b.kind];
      if (!b.preset || !list.includes(b.preset)) throw badRequest("invalid_preset");
      if (b.kind === "tier" && !tierAllowed(b.preset, u)) throw new AppError(403, "account_type_required", undefined, { preset: b.preset });
      bg = { kind: b.kind, preset: b.preset };
    }
    const [nu] = await db.update(U).set({ profileBg: bg, updatedAt: new Date() }).where(eq(U.id, uid)).returning();
    return { profile: await profileView(nu, uid) };
  });

  app.delete("/me/profile-background", { preHandler: requireAuth }, async (req) => {
    const [nu] = await db.update(U).set({ profileBg: null, updatedAt: new Date() }).where(eq(U.id, me(req).id)).returning();
    return { profile: await profileView(nu, nu.id) };
  });

  app.put("/me/animated-avatar", { preHandler: requireVerified }, async (req) => {
    const b = parse(z.object({ mediaId: z.string().uuid() }), req.body);
    const uid = me(req).id;
    if (!(await perkSummary(uid)).animatedAvatar) throw new AppError(403, "perk_required", undefined, { perk: "animated_avatar" });
    const [m] = await db.select().from(schema.media).where(and(eq(schema.media.id, b.mediaId), eq(schema.media.ownerId, uid)));
    if (!m || m.isPrivate || m.purpose !== "avatar_anim") throw badRequest("invalid_media");
    if (m.status !== "ready" || !m.variants?.anim) throw conflict("media_not_ready");
    const [nu] = await db.update(U).set({ avatarAnimUrl: publicMediaUrl(m.id, "anim"), avatarUrl: publicMediaUrl(m.id, "still"), updatedAt: new Date() }).where(eq(U.id, uid)).returning();
    return { profile: await profileView(nu, uid) };
  });

  app.delete("/me/animated-avatar", { preHandler: requireAuth }, async (req) => {
    const [nu] = await db.update(U).set({ avatarAnimUrl: null, updatedAt: new Date() }).where(eq(U.id, me(req).id)).returning();
    return { profile: await profileView(nu, nu.id) };
  });

  app.patch("/me/profile", { preHandler: requireAuth }, async (req) => {
    const b = parse(z.object({
      displayName: z.string().trim().min(1).max(64).optional(), bio: z.string().max(500).optional(),
      website: z.string().url().max(200).nullable().optional(), username: zUsername.optional(),
      avatarMediaId: z.string().uuid().nullable().optional(), coverMediaId: z.string().uuid().nullable().optional(),
      isPrivate: z.boolean().optional(), locale: zLocale.optional(),
      location: z.string().trim().max(80).nullable().optional(), showProfileViews: z.boolean().optional(),
    }), req.body);
    const uid = me(req).id;
    const patch: Partial<typeof U.$inferInsert> = { updatedAt: new Date() };
    if (b.displayName !== undefined) patch.displayName = b.displayName;
    if (b.bio !== undefined) patch.bio = b.bio;
    if (b.website !== undefined) patch.website = b.website;
    if (b.isPrivate !== undefined) patch.isPrivate = b.isPrivate;
    if (b.locale) patch.locale = b.locale;
    if (b.location !== undefined) patch.location = b.location || null;
    if (b.showProfileViews !== undefined) patch.showProfileViews = b.showProfileViews;
    // اسم المستخدم يمر بسياسة الإدارة (موافقة/مدة انتظار/أسماء محجوزة) حتى من النسخ القديمة للتطبيق؛ نفس الاسم = لا شيء
    let usernameRequest: unknown = undefined;
    const [cur] = b.username ? await db.select({ username: U.username }).from(U).where(eq(U.id, uid)) : [];
    if (b.username && cur && cur.username.toLowerCase() !== b.username.toLowerCase()) {
      const { requestUsernameChange } = await import("./social.js");
      usernameRequest = await requestUsernameChange(uid, b.username);
    } else if (b.username && cur && cur.username !== b.username) {
      // تغيير حالة الأحرف فقط لا يُعد اسماً جديداً
      patch.username = b.username;
    }
    for (const [field, col] of [["avatarMediaId", "avatarUrl"], ["coverMediaId", "coverUrl"]] as const) {
      const mid = b[field];
      if (mid === null) patch[col] = null;
      else if (mid) {
        const [m] = await db.select().from(schema.media).where(and(eq(schema.media.id, mid), eq(schema.media.ownerId, uid), eq(schema.media.kind, "image")));
        if (!m || m.isPrivate) throw badRequest("invalid_media");
        patch[col] = publicMediaUrl(m.id, field === "avatarMediaId" ? "md" : "lg");
      }
      // صورة خاصة بالمستخدم: لم تعد صورة WHSTO افتراضية (فلا يستبدلها تغيير الجنس)
      if (field === "avatarMediaId" && mid !== undefined) patch.avatarAssetId = null;
    }
    const [u] = await db.update(U).set(patch).where(eq(U.id, uid)).returning();
    // التحويل من خاص إلى عام: قبول طلبات المتابعة المعلقة
    if (b.isPrivate === false) {
      const pend = await db.update(F).set({ status: "accepted" }).where(and(eq(F.followeeId, uid), eq(F.status, "pending"))).returning();
      for (const p of pend) await setFollowCounts(p.followerId, uid, 1);
    }
    return { profile: await profileView(u, uid), ...(usernameRequest ? { usernameRequest } : {}) };
  });

  app.get("/me/settings", { preHandler: requireAuth }, async (req) => {
    const [s] = await db.select().from(schema.userSettings).where(eq(schema.userSettings.userId, me(req).id));
    return { settings: publicSettings(s) };
  });
  app.patch("/me/settings", { preHandler: requireAuth }, async (req) => {
    const b = parse(z.object({
      showOnline: z.boolean(), showLastSeen: z.boolean(), readReceipts: z.boolean(),
      hideSignupCountry: z.boolean(), profileVisits: z.boolean(), pushPreviews: z.boolean(),
      messagesFrom: z.enum(["everyone", "following", "friends", "none"]), personalization: z.boolean(),
      commentsFrom: z.enum(["everyone", "followers", "following", "friends", "none"]), mentionsFrom: z.enum(["everyone", "following", "none"]),
      sensitiveContentFilter: z.boolean(), shareFriendActivity: z.boolean(), adPersonalization: z.boolean(),
      notificationPrefs: z.record(z.string(), z.boolean()), interests: z.array(z.string().max(32)).max(30),
      ringtone: z.enum(RINGTONES), messageTone: z.enum(MESSAGE_TONES), notificationTone: z.enum(NOTIFICATION_TONES), vibrate: z.boolean(),
      feedScope: z.object({ local: z.boolean(), regional: z.boolean(), global: z.boolean(), language: z.boolean() })
        .refine((v) => v.local || v.regional || v.global, "feed_scope_empty"),
      suggestNotifications: z.boolean(),
      showTyping: z.boolean(),
      presenceStatus: z.enum(["auto", "busy", "dnd", "calls"]),
      presenceText: z.string().trim().max(80).nullable(),
      // مدة الحالة بالدقائق (حتى 7 أيام)، أو null = حتى أغيّرها
      presenceMinutes: z.number().int().min(1).max(10080).nullable(),
      // مؤقت الرسائل المؤقتة للمحادثات الجديدة: 0 = إيقاف
      defaultDisappearingSeconds: z.union([z.literal(0), z.number().int().min(30).max(7 * 86400)]).nullable(),
    }).partial(), req.body);
    const { presenceMinutes, ...rest } = b;
    if (rest.defaultDisappearingSeconds === 0) rest.defaultDisappearingSeconds = null;
    const patch: Partial<typeof schema.userSettings.$inferInsert> = { ...rest, ...(rest.presenceText !== undefined ? { presenceText: rest.presenceText || null } : {}) };
    if (presenceMinutes !== undefined) patch.presenceUntil = presenceMinutes ? new Date(Date.now() + presenceMinutes * 60_000) : null;
    if (rest.presenceStatus === "auto" && !rest.presenceText) { patch.presenceUntil = null; }
    const [s] = await db.update(schema.userSettings).set({ ...patch, updatedAt: new Date() }).where(eq(schema.userSettings.userId, me(req).id)).returning();
    // إخفاء «متصل الآن» أو إظهاره يصل فوراً لمن يعرض صورتك
    if ("showOnline" in patch) notifyAvatar(me(req).id);
    return { settings: publicSettings(s) };
  });

  // ── المتابعة ──
  app.post("/users/:id/follow", { preHandler: requireVerified, config: { rateLimit: { max: 120, timeWindow: "1 hour" } } }, async (req) => {
    const { id } = parse(idParam, req.params);
    const uid = me(req).id;
    if (id === uid) throw badRequest("cannot_follow_self");
    const target = await getUserBy(eq(U.id, id));
    if (!target) throw notFound();
    if (await isBlockedEither(uid, id)) throw forbidden("blocked");
    const status = target.isPrivate ? "pending" : "accepted";
    const ins = await db.insert(F).values({ followerId: uid, followeeId: id, status }).onConflictDoNothing().returning();
    if (ins.length && status === "accepted") await setFollowCounts(uid, id, 1);
    if (ins.length) await notify({ userId: id, type: status === "accepted" ? "follow" : "follow_request", actorId: uid, entityType: "user", entityId: uid });
    return { status: ins[0]?.status ?? (await db.select({ s: F.status }).from(F).where(and(eq(F.followerId, uid), eq(F.followeeId, id))))[0]?.s };
  });
  app.delete("/users/:id/follow", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    await removeFollow(me(req).id, id);
    return { ok: true };
  });
  app.delete("/users/:id/follower", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    await removeFollow(id, me(req).id);
    return { ok: true };
  });
  app.get("/me/follow-requests", { preHandler: requireAuth }, async (req) => {
    const rows = await db.select({ ...userCard, requestedAt: F.createdAt }).from(F).innerJoin(U, eq(U.id, F.followerId))
      .where(and(eq(F.followeeId, me(req).id), eq(F.status, "pending"))).orderBy(desc(F.createdAt)).limit(200);
    return { items: rows };
  });
  app.post("/me/follow-requests/:id/:action", { preHandler: requireAuth }, async (req) => {
    const { id, action } = parse(z.object({ id: z.string().uuid(), action: z.enum(["accept", "decline"]) }), req.params);
    const uid = me(req).id;
    if (action === "accept") {
      const r = await db.update(F).set({ status: "accepted" }).where(and(eq(F.followerId, id), eq(F.followeeId, uid), eq(F.status, "pending"))).returning();
      if (!r.length) throw notFound();
      await setFollowCounts(id, uid, 1);
      await notify({ userId: id, type: "follow", actorId: uid, entityType: "user", entityId: uid, data: { accepted: true } });
    } else await db.delete(F).where(and(eq(F.followerId, id), eq(F.followeeId, uid), eq(F.status, "pending")));
    return { ok: true };
  });

  const listFollows = (dir: "followers" | "following") => async (req: import("fastify").FastifyRequest) => {
    const { id } = parse(idParam, req.params);
    const q = parse(pageQuery, req.query);
    const target = await getUserBy(eq(U.id, id));
    if (!target) throw notFound();
    const viewer = req.user?.id ?? null;
    if (target.isPrivate && viewer !== id && !(viewer && (await isFollowing(viewer, id)))) throw forbidden("private_account");
    const c = decodeCursor(q.cursor);
    const joinCol = dir === "followers" ? F.followerId : F.followeeId;
    const whereCol = dir === "followers" ? F.followeeId : F.followerId;
    const rows = await db.select({ ...userCard, createdAt: F.createdAt }).from(F).innerJoin(U, eq(U.id, joinCol))
      .where(and(eq(whereCol, id), eq(F.status, "accepted"), ne(U.status, "deleted"),
        c ? or(lt(F.createdAt, c.date), and(eq(F.createdAt, c.date), lt(U.id, c.id))) : undefined))
      .orderBy(desc(F.createdAt), desc(U.id)).limit(q.limit + 1);
    const items = rows.slice(0, q.limit);
    return { items, nextCursor: rows.length > q.limit ? encodeCursor(items[items.length - 1].createdAt, items[items.length - 1].id) : null };
  };
  app.get("/users/:id/followers", { preHandler: optionalAuth }, listFollows("followers"));
  app.get("/users/:id/following", { preHandler: optionalAuth }, listFollows("following"));

  // ── الحظر والكتم ──
  app.post("/users/:id/block", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const uid = me(req).id;
    if (id === uid) throw badRequest("cannot_block_self");
    await db.insert(schema.blocks).values({ blockerId: uid, blockedId: id }).onConflictDoNothing();
    await removeFollow(uid, id); await removeFollow(id, uid);
    const [a, b] = pair(uid, id);
    await db.delete(FR).where(and(eq(FR.userA, a), eq(FR.userB, b)));
    await db.delete(schema.closeFriends).where(or(and(eq(schema.closeFriends.userId, uid), eq(schema.closeFriends.friendId, id)), and(eq(schema.closeFriends.userId, id), eq(schema.closeFriends.friendId, uid))));
    notifyAvatar(id, [uid]); notifyAvatar(uid, [id]);
    return { ok: true };
  });
  app.delete("/users/:id/block", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    await db.delete(schema.blocks).where(and(eq(schema.blocks.blockerId, me(req).id), eq(schema.blocks.blockedId, id)));
    notifyAvatar(id, [me(req).id]); notifyAvatar(me(req).id, [id]);
    return { ok: true };
  });
  app.get("/me/blocks", { preHandler: requireAuth }, async (req) => {
    return { items: await db.select(userCard).from(schema.blocks).innerJoin(U, eq(U.id, schema.blocks.blockedId)).where(eq(schema.blocks.blockerId, me(req).id)) };
  });
  app.post("/users/:id/mute", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    await db.insert(schema.mutes).values({ userId: me(req).id, mutedId: id }).onConflictDoNothing();
    return { ok: true };
  });
  app.delete("/users/:id/mute", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    await db.delete(schema.mutes).where(and(eq(schema.mutes.userId, me(req).id), eq(schema.mutes.mutedId, id)));
    return { ok: true };
  });

  // ── الأصدقاء ──
  app.post("/friends/:id/request", { preHandler: [requireVerified, notLimited], config: { rateLimit: { max: 60, timeWindow: "1 hour" } } }, async (req) => {
    const { id } = parse(idParam, req.params);
    const uid = me(req).id;
    if (id === uid) throw badRequest("cannot_friend_self");
    if (!(await getUserBy(eq(U.id, id)))) throw notFound();
    if (await isBlockedEither(uid, id)) throw forbidden("blocked");
    const [a, b] = pair(uid, id);
    const [existing] = await db.select().from(FR).where(and(eq(FR.userA, a), eq(FR.userB, b)));
    if (existing) {
      if (existing.status === "pending" && existing.requestedBy !== uid) {
        await db.update(FR).set({ status: "accepted", acceptedAt: new Date() }).where(and(eq(FR.userA, a), eq(FR.userB, b)));
        await notify({ userId: id, type: "friend_accept", actorId: uid, entityType: "user", entityId: uid });
        return { status: "friends" };
      }
      return { status: existing.status === "accepted" ? "friends" : "request_sent" };
    }
    await db.insert(FR).values({ userA: a, userB: b, requestedBy: uid });
    await notify({ userId: id, type: "friend_request", actorId: uid, entityType: "user", entityId: uid });
    return { status: "request_sent" };
  });
  app.post("/friends/:id/accept", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const uid = me(req).id;
    const [a, b] = pair(uid, id);
    const r = await db.update(FR).set({ status: "accepted", acceptedAt: new Date() })
      .where(and(eq(FR.userA, a), eq(FR.userB, b), eq(FR.status, "pending"), eq(FR.requestedBy, id))).returning();
    if (!r.length) throw notFound("no_pending_request");
    await notify({ userId: id, type: "friend_accept", actorId: uid, entityType: "user", entityId: uid });
    return { status: "friends" };
  });
  app.delete("/friends/:id", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    const [a, b] = pair(me(req).id, id);
    await db.delete(FR).where(and(eq(FR.userA, a), eq(FR.userB, b)));
    return { ok: true };
  });
  app.get("/friends", { preHandler: requireAuth }, async (req) => {
    const uid = me(req).id;
    const rows = await db.select({ ...userCard, since: FR.acceptedAt, lastSeenAt: U.lastSeenAt, birthDate: U.birthDate }).from(FR)
      .innerJoin(U, sql`${U.id} = CASE WHEN ${FR.userA} = ${uid} THEN ${FR.userB} ELSE ${FR.userA} END`)
      .where(and(or(eq(FR.userA, uid), eq(FR.userB, uid)), eq(FR.status, "accepted"), ne(U.status, "deleted")))
      .orderBy(U.displayName).limit(2000);
    const pres = await presenceFor(uid, rows.map((r) => r.id));
    return { items: rows.map(({ birthDate, lastSeenAt, ...r }) => ({ ...r, online: pres.get(r.id)?.online ?? null, lastSeenAt: pres.get(r.id)?.lastSeenAt ?? null })) };
  });
  app.get("/friends/requests", { preHandler: requireAuth }, async (req) => {
    const uid = me(req).id;
    const rows = await db.select({ ...userCard, requestedBy: FR.requestedBy, createdAt: FR.createdAt }).from(FR)
      .innerJoin(U, sql`${U.id} = CASE WHEN ${FR.userA} = ${uid} THEN ${FR.userB} ELSE ${FR.userA} END`)
      .where(and(or(eq(FR.userA, uid), eq(FR.userB, uid)), eq(FR.status, "pending"))).orderBy(desc(FR.createdAt));
    return { incoming: rows.filter((r) => r.requestedBy !== uid), outgoing: rows.filter((r) => r.requestedBy === uid) };
  });
  app.get("/friends/birthdays", { preHandler: requireAuth }, async (req) => {
    const uid = me(req).id;
    // أعياد الميلاد خلال 30 يوماً (اليوم والشهر فقط، دون كشف السنة)
    const rows = await db.execute(sql`
      SELECT u.id, u.username, u.display_name AS "displayName", u.avatar_url AS "avatarUrl",
        to_char(u.birth_date, 'MM-DD') AS day,
        ((make_date(extract(year from now())::int + CASE WHEN to_char(u.birth_date,'MM-DD') < to_char(now(),'MM-DD') THEN 1 ELSE 0 END,
          extract(month from u.birth_date)::int, LEAST(extract(day from u.birth_date)::int, 28)) - current_date)) AS "inDays"
      FROM friendships f JOIN users u ON u.id = CASE WHEN f.user_a = ${uid} THEN f.user_b ELSE f.user_a END
      WHERE (f.user_a = ${uid} OR f.user_b = ${uid}) AND f.status = 'accepted' AND u.birth_date IS NOT NULL AND u.status = 'active'
      ORDER BY "inDays" LIMIT 50`);
    return { items: rows.rows.filter((r) => Number(r.inDays) <= 30) };
  });

  // مجموعات الأصدقاء
  app.get("/friend-groups", { preHandler: requireAuth }, async (req) => {
    const groups = await db.select().from(schema.friendGroups).where(eq(schema.friendGroups.ownerId, me(req).id));
    const members = groups.length ? await db.select({ groupId: schema.friendGroupMembers.groupId, ...userCard }).from(schema.friendGroupMembers)
      .innerJoin(U, eq(U.id, schema.friendGroupMembers.userId)).where(inArray(schema.friendGroupMembers.groupId, groups.map((g) => g.id))) : [];
    return { items: groups.map((g) => ({ ...g, members: members.filter((m) => m.groupId === g.id) })) };
  });
  app.post("/friend-groups", { preHandler: requireAuth }, async (req) => {
    const b = parse(z.object({ name: z.string().trim().min(1).max(60), memberIds: z.array(z.string().uuid()).max(200).default([]) }), req.body);
    const uid = me(req).id;
    for (const m of b.memberIds) if (!(await areFriends(uid, m))) throw badRequest("not_a_friend");
    const [g] = await db.insert(schema.friendGroups).values({ ownerId: uid, name: b.name }).returning();
    if (b.memberIds.length) await db.insert(schema.friendGroupMembers).values(b.memberIds.map((userId) => ({ groupId: g.id, userId })));
    return { group: g };
  });
  app.delete("/friend-groups/:id", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    await db.delete(schema.friendGroups).where(and(eq(schema.friendGroups.id, id), eq(schema.friendGroups.ownerId, me(req).id)));
    return { ok: true };
  });

  /** بطاقات مستخدمين بالمعرّفات (لعرض أسماء من اختارهم المستخدم سابقاً في جمهور قصة أو قائمة إخفاء) */
  app.get("/users-by-ids", { preHandler: requireAuth }, async (req) => {
    const { ids } = parse(z.object({ ids: z.string().max(20000) }), req.query);
    const list = [...new Set(ids.split(",").map((x) => x.trim()).filter((x) => /^[0-9a-f-]{36}$/i.test(x)))].slice(0, 500);
    if (!list.length) return { items: [] };
    const viewer = me(req).id;
    return { items: await db.select(userCard).from(U).where(and(inArray(U.id, list), eq(U.status, "active"),
      sql`NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker_id = ${U.id} AND b.blocked_id = ${viewer}) OR (b.blocker_id = ${viewer} AND b.blocked_id = ${U.id}))`)) };
  });

  // الأصدقاء المقربون
  app.get("/me/close-friends", { preHandler: requireAuth }, async (req) => ({
    items: await db.select(userCard).from(schema.closeFriends).innerJoin(U, eq(U.id, schema.closeFriends.friendId)).where(eq(schema.closeFriends.userId, me(req).id)),
  }));
  app.put("/me/close-friends/:id", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    if (id === me(req).id) throw badRequest("invalid");
    await db.insert(schema.closeFriends).values({ userId: me(req).id, friendId: id }).onConflictDoNothing();
    return { ok: true };
  });
  app.delete("/me/close-friends/:id", { preHandler: requireAuth }, async (req) => {
    const { id } = parse(idParam, req.params);
    await db.delete(schema.closeFriends).where(and(eq(schema.closeFriends.userId, me(req).id), eq(schema.closeFriends.friendId, id)));
    return { ok: true };
  });

  // ── البحث والاقتراحات ──
  app.get("/search/users", { preHandler: optionalAuth }, async (req) => {
    const q = parse(z.object({ q: z.string().trim().min(1).max(64), limit: z.coerce.number().min(1).max(50).default(20), verified: z.enum(["true", "false"]).optional() }), req.query);
    const term = q.q.replace(/^@/, "").toLowerCase();
    const viewer = req.user?.id;
    const rows = await db.select({ ...userCard, followerCount: U.followerCount }).from(U).where(and(
      eq(U.status, "active"),
      or(ilike(U.username, `%${likeEscape(term)}%`), ilike(U.displayName, `%${likeEscape(term)}%`)),
      q.verified === "true" ? sql`${U.verifiedType} IS NOT NULL` : undefined,
      viewer ? sql`NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker_id = ${U.id} AND b.blocked_id = ${viewer}) OR (b.blocker_id = ${viewer} AND b.blocked_id = ${U.id}))` : undefined,
    )).orderBy(sql`(lower(${U.username}) = ${term}) DESC`,
      // ميزة «أولوية البحث» لنوع التوثيق: دفعة معتدلة لا تتجاوز التطابق الأقوى
      sql`similarity(lower(${U.username}) || ' ' || lower(${U.displayName}), ${term}) + CASE WHEN EXISTS (SELECT 1 FROM verification_types vt WHERE vt.key = ${U.verifiedType} AND vt.active AND (vt.benefits->>'searchBoost')::boolean IS TRUE) THEN 0.15 ELSE 0 END DESC`,
      desc(U.followerCount)).limit(q.limit);
    return { items: rows };
  });

  // واجهة قديمة (إصدارات سابقة من التطبيق): نفس محرك «أصدقاء قد تعرفهم»
  app.get("/suggestions/users", { preHandler: requireAuth }, async (req) => ({ items: await suggestPeople(me(req).id, { limit: 20 }) }));

  // الإبلاغ: modules/safety.ts

  // ── رموز الإشعارات الفورية ──
  app.post("/me/push-tokens", { preHandler: requireAuth }, async (req) => {
    const b = parse(z.object({ token: z.string().min(10).max(4096), platform: z.enum(["android", "ios", "web"]), callChannel: z.enum(["calls_ring"]).nullable().default(null) }), req.body);
    await db.insert(schema.pushTokens).values({ ...b, userId: me(req).id }).onConflictDoUpdate({ target: schema.pushTokens.token, set: { userId: me(req).id, platform: b.platform, callChannel: b.callChannel } });
    return { ok: true };
  });
  // عند تسجيل الخروج: يتوقف هذا الجهاز عن تلقي إشعارات الحساب
  app.delete("/me/push-tokens", { preHandler: requireAuth }, async (req) => {
    const b = parse(z.object({ token: z.string().min(10).max(4096) }), req.body);
    await db.delete(schema.pushTokens).where(and(eq(schema.pushTokens.token, b.token), eq(schema.pushTokens.userId, me(req).id)));
    return { ok: true };
  });

  // أجهزة هذا الحساب المسجّلة للإشعارات (بلا الرموز نفسها)
  app.get("/me/push-tokens", { preHandler: requireAuth }, async (req) => {
    const { isExpoToken } = await import("../lib/expo-push.js");
    const rows = await db.select().from(schema.pushTokens).where(eq(schema.pushTokens.userId, me(req).id));
    return { items: rows.map((r) => ({ id: r.id, platform: r.platform, kind: isExpoToken(r.token) ? "expo" : "native", createdAt: r.createdAt })) };
  });
  // إشعار تجريبي إلى أجهزة صاحب الحساب فقط. delaySec يسمح بإغلاق التطبيق قبل وصوله لاختبار الخلفية والإغلاق الكامل
  app.post("/me/push-test", { preHandler: requireAuth, config: { rateLimit: { max: 5, timeWindow: "10 minutes" } } }, async (req) => {
    const b = parse(z.object({ delaySec: z.number().int().min(0).max(60).default(0) }), req.body ?? {});
    const { sendPush } = await import("../lib/push.js");
    const uid = me(req).id;
    const n = { type: "test", entityType: null, entityId: null };
    const devices = (await db.select({ id: schema.pushTokens.id }).from(schema.pushTokens).where(eq(schema.pushTokens.userId, uid))).length;
    if (!devices) return { devices: 0, results: [] };
    if (b.delaySec > 0) {
      setTimeout(() => { sendPush(uid, n).catch((e) => console.error("[push-test]", (e as Error).message)); }, b.delaySec * 1000).unref();
      return { devices, scheduled: true, delaySec: b.delaySec };
    }
    const results = await sendPush(uid, n);
    return { devices, results: results.map((r) => ({ via: r.via, ok: r.ok, error: r.error ?? null })) };
  });

  // ── تصدير البيانات (حق الوصول) ──
  app.get("/me/export", { preHandler: requireAuth, config: { rateLimit: { max: 3, timeWindow: "1 hour" } } }, async (req) => {
    const uid = me(req).id;
    const [user] = await db.select().from(U).where(eq(U.id, uid));
    const { passwordHash, totpSecretEnc, recoveryCodesHash, ...safeUser } = user;
    const [settings, posts, comments, following, followers, txs, sessions, msgs] = await Promise.all([
      db.select().from(schema.userSettings).where(eq(schema.userSettings.userId, uid)),
      db.select().from(schema.posts).where(eq(schema.posts.authorId, uid)),
      db.select().from(schema.comments).where(eq(schema.comments.authorId, uid)),
      db.select().from(F).where(eq(F.followerId, uid)),
      db.select().from(F).where(eq(F.followeeId, uid)),
      db.select().from(schema.walletTransactions).where(eq(schema.walletTransactions.userId, uid)),
      db.select({ id: schema.sessions.id, deviceName: schema.sessions.deviceName, createdAt: schema.sessions.createdAt, ip: schema.sessions.ip }).from(schema.sessions).where(eq(schema.sessions.userId, uid)),
      db.select().from(schema.messages).where(eq(schema.messages.senderId, uid)),
    ]);
    return { exportedAt: new Date().toISOString(), user: safeUser, settings: settings.map(publicSettings), posts, comments, following, followers, walletTransactions: txs, sessions, sentMessages: msgs };
  });
}
