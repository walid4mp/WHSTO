import type { FastifyBaseLogger } from "fastify";
import { and, eq, inArray, lte, sql } from "drizzle-orm";
import { db, pool, schema } from "./db/index.js";
import { publishSideEffects } from "./modules/posts.js";
import { finalizeCompetition } from "./modules/games.js";
import { settleCampaign } from "./modules/ads.js";
import { endLive } from "./modules/live.js";
import { notify } from "./lib/notify.js";
import { resumePendingMedia } from "./lib/media-processing.js";
import { cleanStaleUploads, purgeMedia } from "./lib/media-cleanup.js";
import { sweepExpiredPerks } from "./lib/profile-perks.js";
import { sweepExpiredVerifications } from "./lib/verification.js";
import { expireLiveLocations } from "./modules/locations.js";
import { sendDueScheduled } from "./modules/chatTools.js";

/**
 * مهام دورية. تعمل نسخة واحدة فقط عبر كل الخوادم بفضل pg_try_advisory_xact_lock،
 * لذا يمكن تشغيل عدة نسخ من الـ API بأمان.
 */
const LOCK_ID = 774_211; // معرف ثابت لقفل المهام

let lastMediaSweep = 0;
let lastSuggestSweep = 0;
export async function runJobsOnce(log?: FastifyBaseLogger, opts: { force?: boolean } = {}) {
  const client = await pool.connect();
  try {
    // قفل على مستوى المعاملة: يعمل مع Connection Pooling (Neon/PgBouncer)، ويتحرر تلقائياً عند أي انقطاع
    await client.query("BEGIN");
    const { rows } = await client.query<{ ok: boolean }>("SELECT pg_try_advisory_xact_lock($1) AS ok", [LOCK_ID]);
    if (!rows[0].ok) return { skipped: true };
    const out: Record<string, number> = {};
    const step = async (name: string, fn: () => Promise<number>) => {
      try { out[name] = await fn(); } catch (e) { log?.error({ err: e, job: name }, "job_failed"); out[name] = -1; }
    };

    // 1) نشر المنشورات المجدولة
    await step("scheduledPosts", async () => {
      const due = await db.update(schema.posts).set({ status: "published", publishedAt: new Date() })
        .where(and(eq(schema.posts.status, "scheduled"), lte(schema.posts.scheduledAt, new Date()))).returning();
      for (const p of due) await publishSideEffects(p);
      return due.length;
    });
    // 2) حذف الرسائل المؤقتة المنتهية (حذف المحتوى فعلياً)
    await step("disappearingMessages", async () => {
      // نلتقط الوسائط قبل فصلها عن الرسائل ثم نحذف ملفاتها من التخزين (محتوى خاص انتهت مدته)
      const rows = (await db.execute(sql`WITH old AS (SELECT id, media_id FROM messages WHERE expires_at <= now() AND deleted_at IS NULL FOR UPDATE)
        UPDATE messages SET body = NULL, media_id = NULL, deleted_at = now(), meta = CASE WHEN messages.kind = 'location' THEN '{}'::jsonb ELSE messages.meta END FROM old WHERE messages.id = old.id RETURNING old.media_id AS "mediaId"`)).rows as Array<{ mediaId: string | null }>;
      const ids = rows.map((r) => r.mediaId).filter((x): x is string => !!x);
      if (ids.length) await purgeMedia(ids, "message_expired");
      return rows.length;
    });
    // مشاركات الموقع المباشر المنتهية: مسح الإحداثيات وإبلاغ الأعضاء
    await step("liveLocations", expireLiveLocations);
    await step("scheduledMessages", () => sendDueScheduled());
    // 3) المسابقات: تشغيل المجدولة وإنهاء المنتهية
    await step("competitions", async () => {
      await db.update(schema.competitions).set({ status: "running" }).where(and(eq(schema.competitions.status, "scheduled"), lte(schema.competitions.startsAt, new Date())));
      const ended = await db.select({ id: schema.competitions.id }).from(schema.competitions).where(and(inArray(schema.competitions.status, ["scheduled", "running"]), lte(schema.competitions.endsAt, new Date())));
      for (const c of ended) await finalizeCompetition(c.id);
      return ended.length;
    });
    // 4) الحملات المنتهية زمنياً: إغلاق واسترداد الميزانية غير المنفقة
    await step("campaigns", async () => {
      const ended = await db.select({ id: schema.campaigns.id }).from(schema.campaigns).where(and(inArray(schema.campaigns.status, ["active", "paused"]), lte(schema.campaigns.endsAt, new Date())));
      for (const c of ended) await db.transaction((tx) => settleCampaign(c.id, "completed", tx));
      // حملات لم تُدفع خلال 7 أيام تُلغى
      await db.update(schema.campaigns).set({ status: "cancelled" }).where(and(eq(schema.campaigns.status, "draft"), sql`${schema.campaigns.createdAt} < now() - interval '7 days'`));
      return ended.length;
    });
    // 4b) صلاحيات الملف الشخصي المنتهية: إزالة الخلفية/الصورة المتحركة التي لم تعد مسموحة
    await step("profilePerks", sweepExpiredPerks);
    // 5) انتهاء التوثيق المؤقت: الحساب حسب users.verified_until (مع السجل)، والطلب القديم يُعلَّم منتهياً فقط
    await step("verificationExpiry", async () => {
      await db.update(schema.verificationRequests).set({ status: "expired" }).where(and(eq(schema.verificationRequests.status, "approved"), lte(schema.verificationRequests.expiresAt, new Date())));
      return sweepExpiredVerifications();
    });
    // 5b) باقات الاشتراك: إشعار قبل الانتهاء، تجديد تلقائي من الرصيد، فترة سماح، ثم انتهاء
    await step("subscriptions", async () => (await import("./lib/plans.js")).sweepSubscriptions());
    // 6) رفع التعليق المؤقت وانتهاء VIP
    await step("suspensions", async () => (await db.update(schema.users).set({ status: "active", statusReason: null, suspendedUntil: null }).where(and(eq(schema.users.status, "suspended"), lte(schema.users.suspendedUntil, new Date()))).returning({ id: schema.users.id })).length);
    await step("vipExpiry", async () => (await db.update(schema.users).set({ isVip: false, vipUntil: null }).where(and(eq(schema.users.isVip, true), lte(schema.users.vipUntil, new Date()))).returning({ id: schema.users.id })).length);
    // 7) بث مباشر عالق (لا نشاط منذ 12 ساعة)
    await step("staleLive", async () => {
      const stale = await db.select({ id: schema.liveStreams.id }).from(schema.liveStreams).where(and(eq(schema.liveStreams.status, "live"), sql`${schema.liveStreams.startedAt} < now() - interval '12 hours'`));
      for (const l of stale) await endLive(l.id, "timeout");
      return stale.length;
    });
    // 8) ذكرى العلاقة (مرة يومياً لكل علاقة)
    await step("anniversaries", async () => {
      const rows = (await db.execute(sql`SELECT id, user_a AS "a", user_b AS "b", extract(year FROM age(current_date, since))::int AS years FROM relationships
        WHERE status = 'active' AND since IS NOT NULL AND since < current_date AND to_char(since, 'MM-DD') = to_char(current_date, 'MM-DD')`)).rows as Array<{ id: string; a: string; b: string; years: number }>;
      for (const r of rows) for (const u of [r.a, r.b]) {
        const [n] = await db.select({ id: schema.notifications.id }).from(schema.notifications).where(and(eq(schema.notifications.userId, u), eq(schema.notifications.type, "love_anniversary"), eq(schema.notifications.entityId, r.id), sql`${schema.notifications.createdAt}::date = current_date`));
        if (!n) await notify({ userId: u, type: "love_anniversary", entityType: "relationship", entityId: r.id, data: { years: r.years } });
      }
      return rows.length;
    });
    // 8.5) الألعاب: مباريات جارية بلا مؤقت، وانتهاء تذاكر المطابقة وإعادة المحاولة بنافذة أوسع
    await step("matches", async () => (await import("./lib/match.js")).sweepMatches());
    await step("matchmaking", async () => (await import("./modules/matchmaking.js")).sweepMatchmaking());
    // 9) تنظيف: رموز OTP والجلسات المنتهية ودعوات المجتمعات
    await step("cleanup", async () => {
      const a = await db.execute(sql`DELETE FROM otp_codes WHERE expires_at < now() - interval '1 day'`);
      const b = await db.execute(sql`DELETE FROM sessions WHERE expires_at < now() - interval '30 days'`);
      // سجلات فتح الرسائل المحمية لا تبقى بعد حذف محتواها
      const c = await db.execute(sql`DELETE FROM message_views v USING messages m WHERE m.id = v.message_id AND m.deleted_at IS NOT NULL`);
      return (a.rowCount ?? 0) + (b.rowCount ?? 0) + (c.rowCount ?? 0);
    });
    // 10) ملفات رُفعت لمنشور أو قصة أو رسالة ولم تُنشر خلال 48 ساعة: تُحذف من التخزين (مرة كل ساعة على الأكثر)
    // 11) إشعارات «أصدقاء قد تعرفهم» (كل 6 ساعات، وبحد أقصى مرة كل 3 أيام لكل مستخدم)
    if (opts.force || Date.now() - lastSuggestSweep > 6 * 60 * 60_000) {
      lastSuggestSweep = Date.now();
      await step("friendSuggestions", async () => (await import("./modules/discovery.js")).notifyFriendSuggestions());
    }
    if (opts.force || Date.now() - lastMediaSweep > 60 * 60_000) {
      lastMediaSweep = Date.now();
      await step("abandonedMedia", () => purgeMedia(null, "abandoned_upload"));
      await step("staleUploads", () => cleanStaleUploads());
    }
    return out;
  } finally {
    await client.query("ROLLBACK").then(() => client.release(), (e: Error) => client.release(e));
  }
}

export function startJobs(log: FastifyBaseLogger, intervalMs = 60_000) {
  void resumePendingMedia().catch((e) => log.error({ err: e }, "resume_media_failed"));
  const tick = () => runJobsOnce(log).catch((e) => log.error({ err: e }, "jobs_tick_failed"));
  const t = setInterval(tick, intervalMs);
  t.unref();
  void tick();
  return () => clearInterval(t);
}
