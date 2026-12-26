import fsp from "node:fs/promises";
import path from "node:path";
import { sql, type SQL } from "drizzle-orm";
import { db } from "../db/index.js";
import { removeMediaFiles } from "./media-processing.js";
import { storageErrorCode, storageRoot } from "./storage.js";

/**
 * شرط «الوسيط لم يعد مستخدماً»: لا منشور أو قصة غير محذوفين، ولا رسالة، ولا ذكرى، ولا وثيقة توثيق،
 * ولا إعلان، ولا صورة شخصية أو غلاف أو أيقونة أو ملصق يشير إليه برابط.
 * القصص المنتهية تبقى مستخدمة (الأرشيف والقصص المميزة)؛ فقط ما حذفه صاحبه يُعتبر غير مستخدم.
 */
// المراجع المباشرة (تُنفَّذ كربط عكسي سريع)
const FK_UNUSED = sql`
  NOT EXISTS (SELECT 1 FROM post_media pm JOIN posts p ON p.id = pm.post_id WHERE pm.media_id = m.id AND p.deleted_at IS NULL)
  AND NOT EXISTS (SELECT 1 FROM posts p WHERE p.cover_media_id = m.id AND p.deleted_at IS NULL)
  AND NOT EXISTS (SELECT 1 FROM stories s WHERE s.media_id = m.id AND s.deleted_at IS NULL)
  AND NOT EXISTS (SELECT 1 FROM messages x WHERE x.media_id = m.id)
  AND NOT EXISTS (SELECT 1 FROM channel_messages c WHERE c.media_id = m.id)
  AND NOT EXISTS (SELECT 1 FROM love_memories l WHERE l.media_id = m.id)
  AND NOT EXISTS (SELECT 1 FROM verification_documents v WHERE v.media_id = m.id)
  AND NOT EXISTS (SELECT 1 FROM campaigns k WHERE k.creative->>'mediaId' = m.id::text)`;
// المراجع عبر الروابط المحفوظة (صورة شخصية، غلاف، أيقونة، ملصق...)
const URL_UNUSED = sql`
  NOT EXISTS (SELECT 1 FROM users u WHERE strpos(coalesce(u.avatar_url, '') || coalesce(u.cover_url, '') || coalesce(u.avatar_anim_url, '') || coalesce(u.profile_bg::text, ''), m.id::text) > 0)
  AND NOT EXISTS (SELECT 1 FROM communities cm WHERE strpos(coalesce(cm.icon_url, '') || coalesce(cm.banner_url, ''), m.id::text) > 0)
  AND NOT EXISTS (SELECT 1 FROM conversations cv WHERE strpos(coalesce(cv.avatar_url, ''), m.id::text) > 0)
  AND NOT EXISTS (SELECT 1 FROM story_highlights h WHERE strpos(coalesce(h.cover_url, ''), m.id::text) > 0)
  AND NOT EXISTS (SELECT 1 FROM gifts g WHERE strpos(coalesce(g.icon_url, '') || coalesce(g.animation_url, ''), m.id::text) > 0)
  AND NOT EXISTS (SELECT 1 FROM stickers st WHERE strpos(st.url, m.id::text) > 0)`;
const UNUSED = sql`${FK_UNUSED} AND ${URL_UNUSED}`;

/** هل ما زال محتوى باقٍ يستخدم هذا الوسيط؟ */
export async function mediaInUse(id: string) {
  const r = await db.execute(sql`SELECT 1 FROM media m WHERE m.id = ${id} AND ${UNUSED}`);
  return r.rows.length === 0;
}

/** وسائط المحادثات والمنشورات والقصص التي رُفعت ولم تُستخدم خلال 48 ساعة (أُلغي النشر أو أُغلق التطبيق) */
const ABANDONED = sql`m.purpose IN ('post', 'reel', 'story', 'message') AND m.created_at < now() - interval '48 hours'`;

/**
 * يحذف سجل الوسيط وملفاته من التخزين إن لم يعد مستخدماً. السجل يُحذف أولاً فلا يُقدَّم الملف لأحد بعدها،
 * وفشل حذف الملف نفسه يُسجَّل ولا يوقف الباقي. ids = null: تنظيف الوسائط المتروكة (بحد أقصى 200 في المرة).
 */
export async function purgeMedia(ids: string[] | null, reason: string): Promise<number> {
  if (ids && !ids.length) return 0;
  const which: SQL = ids ? sql`m.id IN (${sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `)})` : ABANDONED;
  // أولاً المرشحون بلا مراجع مباشرة (سريع)، ثم فحص الروابط عليهم فقط
  const rows = (await db.execute(sql`SELECT m.id, m.storage_key AS "key" FROM media m
    WHERE m.id IN (SELECT m.id FROM media m WHERE ${which} AND ${FK_UNUSED} ORDER BY m.created_at LIMIT 200) AND ${URL_UNUSED}`)).rows as Array<{ id: string; key: string }>;
  let n = 0;
  for (const r of rows) {
    const del = await db.execute(sql`DELETE FROM media m WHERE m.id = ${r.id} AND ${UNUSED} RETURNING m.id`).catch((e) => {
      if (!["23001", "23503"].includes((e as { cause?: { code?: string } }).cause?.code ?? "")) throw e; // ما زال مستخدماً في جدول آخر (صورة منتج في المتجر)
      return null;
    });
    if (!del?.rows.length) continue;
    n++;
    await removeMediaFiles(r.key).catch((e) => console.error(`[media] ${r.id} file removal failed: ${storageErrorCode(e)}`));
  }
  if (n) console.log(`[media] purged ${n} unused media (${reason})`);
  return n;
}

/** يشغّل الحذف في الخلفية دون أن يؤخر رد المستخدم أو يفشله */
export function purgeLater(ids: Array<string | null | undefined>, reason: string) {
  const clean = [...new Set(ids.filter((x): x is string => !!x))];
  if (!clean.length) return;
  setImmediate(() => { purgeMedia(clean, reason).catch((e) => console.error(`[media] purge failed (${reason}): ${(e as Error).message}`)); });
}

/**
 * رفع انقطع بسبب توقف الخادم نفسه (إعادة تشغيل أثناء الرفع) يترك upload.bin ناقصاً على القرص المحلي.
 * نحذف كل مجلد رفع لم يكتمل منذ أكثر من 3 ساعات (لا يوجد رفع حقيقي يستغرق هذا).
 */
export async function cleanStaleUploads(maxAgeMs = 3 * 3600e3): Promise<number> {
  let n = 0;
  const now = Date.now();
  const walk = async (dir: string, depth: number): Promise<void> => {
    const entries = await fsp.readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory() && depth < 3) await walk(full, depth + 1);
      else if (e.isFile() && e.name === "upload.bin") {
        const st = await fsp.stat(full).catch(() => null);
        if (st && now - st.mtimeMs > maxAgeMs) { await fsp.rm(dir, { recursive: true, force: true }).catch(() => {}); n++; }
      }
    }
  };
  await walk(storageRoot, 0);
  if (n) console.log(`[media] removed ${n} interrupted upload(s) left on disk`);
  return n;
}
