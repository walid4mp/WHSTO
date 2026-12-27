import { and, eq, or, sql } from "drizzle-orm";
import { db, schema, type DBOrTx } from "../db/index.js";

export const pair = (a: string, b: string) => (a < b ? [a, b] as const : [b, a] as const);

export async function isBlockedEither(a: string, b: string, tx: DBOrTx = db) {
  const [r] = await tx.select({ x: sql`1` }).from(schema.blocks).where(or(
    and(eq(schema.blocks.blockerId, a), eq(schema.blocks.blockedId, b)),
    and(eq(schema.blocks.blockerId, b), eq(schema.blocks.blockedId, a)))).limit(1);
  return !!r;
}
export async function isFollowing(follower: string, followee: string) {
  const [r] = await db.select({ x: sql`1` }).from(schema.follows).where(and(
    eq(schema.follows.followerId, follower), eq(schema.follows.followeeId, followee), eq(schema.follows.status, "accepted"))).limit(1);
  return !!r;
}
export async function areFriends(a: string, b: string) {
  const [x, y] = pair(a, b);
  const [r] = await db.select({ x: sql`1` }).from(schema.friendships).where(and(
    eq(schema.friendships.userA, x), eq(schema.friendships.userB, y), eq(schema.friendships.status, "accepted"))).limit(1);
  return !!r;
}

export const userCard = {
  id: schema.users.id, username: schema.users.username, displayName: schema.users.displayName,
  avatarUrl: schema.users.avatarUrl, verifiedType: schema.users.verifiedType, isVip: schema.users.isVip, level: schema.users.level,
  // شارة باقة الاشتراك (منفصلة عن التوثيق)، فقط ما دامت فعّالة
  planKey: sql<string | null>`CASE WHEN ${schema.users.planUntil} > now() THEN ${schema.users.planKey} END`,
};

/** شرط SQL: هل يستطيع viewer رؤية منشور visibility/author؟ */
export function canViewPostSql(viewerId: string | null) {
  const P = schema.posts;
  if (!viewerId) return sql`(${P.visibility} = 'public' AND NOT EXISTS (SELECT 1 FROM users au WHERE au.id = ${P.authorId} AND au.is_private))`;
  return sql`(
    ${P.authorId} = ${viewerId}
    OR (
      NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker_id = ${P.authorId} AND b.blocked_id = ${viewerId}) OR (b.blocker_id = ${viewerId} AND b.blocked_id = ${P.authorId}))
      AND (
        (${P.visibility} = 'public' AND (
          NOT EXISTS (SELECT 1 FROM users au WHERE au.id = ${P.authorId} AND au.is_private)
          OR EXISTS (SELECT 1 FROM follows f WHERE f.follower_id = ${viewerId} AND f.followee_id = ${P.authorId} AND f.status = 'accepted')))
        OR (${P.visibility} = 'followers' AND EXISTS (SELECT 1 FROM follows f WHERE f.follower_id = ${viewerId} AND f.followee_id = ${P.authorId} AND f.status = 'accepted'))
        OR (${P.visibility} = 'friends' AND EXISTS (SELECT 1 FROM friendships fr WHERE fr.status = 'accepted' AND ((fr.user_a = ${viewerId} AND fr.user_b = ${P.authorId}) OR (fr.user_b = ${viewerId} AND fr.user_a = ${P.authorId}))))
        OR (${P.visibility} = 'close_friends' AND EXISTS (SELECT 1 FROM close_friends cf WHERE cf.user_id = ${P.authorId} AND cf.friend_id = ${viewerId}))
      )
    )
  )`;
}

export async function addXp(userId: string, amount: number, reason: string, refId?: string, tx: DBOrTx = db) {
  const ins = await tx.insert(schema.xpEvents).values({ userId, amount, reason, refId: refId ?? null }).onConflictDoNothing().returning({ id: schema.xpEvents.id });
  if (!ins.length) return;
  // المستوى = floor(sqrt(xp/100)) + 1
  await tx.update(schema.users).set({
    xp: sql`${schema.users.xp} + ${amount}`,
    level: sql`floor(sqrt(greatest(${schema.users.xp} + ${amount}, 0) / 100.0))::int + 1`,
  }).where(eq(schema.users.id, userId));
}
