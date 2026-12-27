import { and, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { social } from "./social-settings.js";

/** @handle بالأحرف المسموحة لأسماء المستخدمين، في بداية النص أو بعد فراغ/علامة ترقيم */
const MENTION_RE = /(?:^|[\s(،,.!؟?:;])@([a-zA-Z0-9_.]{3,32})/g;
export function extractHandles(text: string): string[] {
  return [...new Set([...text.matchAll(MENTION_RE)].map((m) => m[1].replace(/\.+$/, "").toLowerCase()))].filter((h) => h.length >= 3);
}

export type Mention = { id: string; handle: string };
/**
 * يحوّل الإشارات في النص إلى معرّفات حسابات حقيقية: حسابات نشطة فقط، دون الكاتب نفسه، ودون من بينه وبين الكاتب حظر.
 * يحترم إعداد الإدارة (تعطيل الإشارات أو حدها الأقصى لكل منشور/تعليق).
 */
export async function resolveMentions(text: string, authorId: string): Promise<Mention[]> {
  const cfg = await social("social.mentions");
  if (!cfg.enabled) return [];
  const handles = extractHandles(text).slice(0, Math.max(0, cfg.maxPerItem));
  if (!handles.length) return [];
  const rows = await db.select({ id: schema.users.id, username: schema.users.username }).from(schema.users)
    .where(and(inArray(sql`lower(${schema.users.username})`, handles), eq(schema.users.status, "active"),
      sql`${schema.users.id} <> ${authorId}`,
      sql`NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker_id = ${schema.users.id} AND b.blocked_id = ${authorId}) OR (b.blocker_id = ${authorId} AND b.blocked_id = ${schema.users.id}))`,
      // من قيّد الكاتب، أو لا يسمح بالإشارة إليه (أحد / من يتابعهم فقط): لا تُسجَّل الإشارة ولا يُشعر
      sql`NOT EXISTS (SELECT 1 FROM restricts r WHERE r.user_id = ${schema.users.id} AND r.restricted_id = ${authorId})`,
      sql`(SELECT coalesce(max(s.mentions_from), 'everyone') FROM user_settings s WHERE s.user_id = ${schema.users.id}) <> 'none'`,
      sql`((SELECT coalesce(max(s.mentions_from), 'everyone') FROM user_settings s WHERE s.user_id = ${schema.users.id}) <> 'following'
        OR EXISTS (SELECT 1 FROM follows f WHERE f.follower_id = ${schema.users.id} AND f.followee_id = ${authorId} AND f.status = 'accepted'))`));
  return rows.map((r) => ({ id: r.id, handle: r.username.toLowerCase() }));
}

/** الإشارات المخزنة لعرضها: النص المكتوب ← الحساب بحالته الحالية (حتى لو تغيّر اسمه) */
export async function commentMentionsMap(commentIds: string[]) {
  const out = new Map<string, Array<{ handle: string; id: string; username: string }>>();
  if (!commentIds.length) return out;
  const rows = await db.select({ commentId: schema.commentMentions.commentId, handle: schema.commentMentions.handle, id: schema.users.id, username: schema.users.username })
    .from(schema.commentMentions).innerJoin(schema.users, eq(schema.users.id, schema.commentMentions.userId))
    .where(and(inArray(schema.commentMentions.commentId, commentIds), eq(schema.users.status, "active")));
  for (const r of rows) {
    const list = out.get(r.commentId) ?? [];
    list.push({ handle: r.handle ?? r.username.toLowerCase(), id: r.id, username: r.username });
    out.set(r.commentId, list);
  }
  return out;
}
