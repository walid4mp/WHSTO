import { and, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { userCard } from "./social.js";
import { mediaView } from "../modules/media.js";

const S = schema.stories;

/**
 * شرط SQL لرؤية القصة: صاحبها دائماً، وغيره حسب الجمهور (الجميع، المتابعون، الأصدقاء، المقربون، أشخاص محددون)،
 * بشرط ألا يكون بينهما حظر وألا يكون ضمن «إخفاء القصة عن».
 */
export function canViewStorySql(viewer: string) {
  return sql`(
    ${S.authorId} = ${viewer} OR (
      NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker_id = ${S.authorId} AND b.blocked_id = ${viewer}) OR (b.blocker_id = ${viewer} AND b.blocked_id = ${S.authorId}))
      AND NOT (${S.hiddenFrom} ? ${viewer})
      AND (
        (${S.audience} = 'public' AND (NOT (SELECT is_private FROM users WHERE id = ${S.authorId}) OR EXISTS (SELECT 1 FROM follows f WHERE f.follower_id = ${viewer} AND f.followee_id = ${S.authorId} AND f.status='accepted')))
        OR (${S.audience} = 'followers' AND EXISTS (SELECT 1 FROM follows f WHERE f.follower_id = ${viewer} AND f.followee_id = ${S.authorId} AND f.status='accepted'))
        OR (${S.audience} = 'friends' AND EXISTS (SELECT 1 FROM friendships fr WHERE fr.status='accepted' AND ((fr.user_a = ${viewer} AND fr.user_b = ${S.authorId}) OR (fr.user_b = ${viewer} AND fr.user_a = ${S.authorId}))))
        OR (${S.audience} = 'close_friends' AND EXISTS (SELECT 1 FROM close_friends cf WHERE cf.user_id = ${S.authorId} AND cf.friend_id = ${viewer}))
        OR (${S.audience} = 'private' AND ${S.customAudience} ? ${viewer})
      )
    )
  )`;
}

type StoryRow = typeof S.$inferSelect;
type MediaRow = typeof schema.media.$inferSelect;

/** القصة كما يراها المستخدم: قوائم الجمهور والإخفاء لصاحبها فقط */
export function storyOut(s: StoryRow, m: MediaRow | null | undefined, viewer: string) {
  const own = s.authorId === viewer;
  return { ...s, customAudience: own ? s.customAudience : undefined, hiddenFrom: own ? s.hiddenFrom : undefined, clientKey: undefined, media: m ? mediaView(m) : null };
}

/** يضيف بيانات المقطع الصوتي (الموسيقى) إلى قائمة قصص جاهزة للعرض */
export async function attachMusic<T extends { musicMediaId?: string | null }>(list: T[]): Promise<Array<T & { music: ReturnType<typeof mediaView> | null }>> {
  const ids = [...new Set(list.map((x) => x.musicMediaId).filter((x): x is string => !!x))];
  const rows = ids.length ? await db.select().from(schema.media).where(and(inArray(schema.media.id, ids), eq(schema.media.status, "ready"))) : [];
  const byId = new Map(rows.map((m) => [m.id, mediaView(m)]));
  return list.map((x) => ({ ...x, music: (x.musicMediaId && byId.get(x.musicMediaId)) || null }));
}

/** معاينات القصص المشاركة في المحادثات: تظهر فقط لمن يحق له مشاهدتها الآن (وإلا «غير متاحة») */
export async function storyPreviews(ids: string[], viewer: string) {
  const out = new Map<string, Record<string, unknown>>();
  const uniq = [...new Set(ids)];
  if (!uniq.length) return out;
  const rows = await db.select({ s: S, m: schema.media, author: userCard }).from(S)
    .innerJoin(schema.users, eq(schema.users.id, S.authorId)).leftJoin(schema.media, eq(schema.media.id, S.mediaId))
    .where(and(inArray(S.id, uniq), isNull(S.deletedAt), gt(S.expiresAt, new Date()), canViewStorySql(viewer)));
  for (const r of rows) {
    out.set(r.s.id, {
      id: r.s.id, type: r.s.type, text: r.s.text?.slice(0, 200) ?? null, background: r.s.background, author: r.author,
      media: r.m ? mediaView(r.m) : null, expiresAt: r.s.expiresAt, unavailable: false,
    });
  }
  return out;
}
