/**
 * حالة الصورة الشخصية الموحّدة كما يحق لمشاهد معيّن رؤيتها:
 *  - online: النقطة الخضراء (presenceFor: الخصوصية، الحظر، إعداد الإدارة، والحضور في المقدمة).
 *  - story: عدد القصص النشطة المرئية للمشاهد وكم منها لم يشاهده (قواعد الجمهور نفسها في canViewStorySql).
 *  - live: بث فيديو قائم (live_streams.status = live، متزامن مع LiveKit عبر webhooks ومهلة انقطاع المضيف)
 *          أو غرفة صوتية مفتوحة يتحدث فيها (مضيف أو على المنصة). البث والغرف الخاصة لا تظهر لغير المسموح لهم.
 * الحظر في أي اتجاه يُخفي كل شيء.
 */
import { and, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { presenceFor, blockedWith } from "./presence.js";
import { canViewStorySql } from "./stories.js";

export type AvatarLive = { kind: "video" | "audio"; id: string; role: "host" | "speaker" };
export type AvatarStatus = { userId: string; online: boolean | null; story: { total: number; unseen: number } | null; live: AvatarLive | null };

const S = schema.stories, L = schema.liveStreams;
export const MAX_STATUS_IDS = 500;

export async function avatarStatuses(viewer: string, rawIds: string[]): Promise<Map<string, AvatarStatus>> {
  const ids = [...new Set(rawIds)].slice(0, MAX_STATUS_IDS);
  const out = new Map<string, AvatarStatus>();
  if (!ids.length) return out;
  const blocked = await blockedWith(viewer, ids.filter((x) => x !== viewer));
  const visible = ids.filter((x) => !blocked.has(x));
  for (const id of ids) out.set(id, { userId: id, online: null, story: null, live: null });
  if (!visible.length) return out;

  const [pres, stories, lives, rooms] = await Promise.all([
    presenceFor(viewer, visible),
    db.select({
      a: S.authorId,
      total: sql<number>`count(*)::int`,
      unseen: sql<number>`count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM story_views v WHERE v.story_id = ${S.id} AND v.viewer_id = ${viewer}))::int`,
    }).from(S).innerJoin(schema.users, eq(schema.users.id, S.authorId))
      .where(and(inArray(S.authorId, visible), isNull(S.deletedAt), gt(S.expiresAt, new Date()), eq(schema.users.status, "active"), canViewStorySql(viewer)))
      .groupBy(S.authorId),
    // البث الخاص لا يظهر إلا لمضيفه ولمن دُعي إليه أو انضم بدعوة
    db.select({ id: L.id, host: L.hostId }).from(L).where(and(inArray(L.hostId, visible), eq(L.status, "live"),
      sql`(NOT ${L.isPrivate} OR ${L.hostId} = ${viewer} OR EXISTS (SELECT 1 FROM live_members lm WHERE lm.live_id = ${L.id} AND lm.user_id = ${viewer} AND lm.role <> 'banned'))`)),
    db.execute(sql`SELECT DISTINCT ON (m.user_id) m.user_id AS uid, r.id AS rid, (r.host_id = m.user_id) AS is_host
      FROM voice_room_members m JOIN voice_rooms r ON r.id = m.room_id AND r.status = 'open'
      WHERE m.user_id IN (${sql.join(visible.map((v) => sql`${v}`), sql`, `)}) AND m.joined_at IS NOT NULL AND m.left_at IS NULL AND (m.seat IS NOT NULL OR r.host_id = m.user_id)
        AND (NOT r.is_private OR EXISTS (SELECT 1 FROM voice_room_members v WHERE v.room_id = r.id AND v.user_id = ${viewer} AND v.role <> 'banned'))
      ORDER BY m.user_id, (r.host_id = m.user_id) DESC, r.created_at DESC`),
  ]);
  for (const id of visible) {
    const o = out.get(id)!;
    o.online = pres.get(id)?.online ?? null;
    const st = stories.find((x) => x.a === id);
    if (st && st.total > 0) o.story = { total: st.total, unseen: st.unseen };
    const lv = lives.find((x) => x.host === id);
    if (lv) o.live = { kind: "video", id: lv.id, role: "host" };
    else {
      const rm = (rooms.rows as Array<{ uid: string; rid: string; is_host: boolean }>).find((x) => x.uid === id);
      if (rm) o.live = { kind: "audio", id: rm.rid, role: rm.is_host ? "host" : "speaker" };
    }
  }
  return out;
}
