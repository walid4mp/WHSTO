import { eq } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { addXp } from "./social.js";
import { notify } from "./notify.js";

/** منح إنجاز (مرة واحدة) مع نقاط الخبرة */
export async function awardAchievement(userId: string, slug: string) {
  const [a] = await db.select().from(schema.achievements).where(eq(schema.achievements.slug, slug));
  if (!a) return false;
  const ins = await db.insert(schema.userAchievements).values({ userId, achievementId: a.id }).onConflictDoNothing().returning();
  if (!ins.length) return false;
  if (a.xp) await addXp(userId, a.xp, "achievement", a.id);
  await notify({ userId, type: "achievement", entityType: "achievement", entityId: a.id, data: { slug, name: a.name } });
  return true;
}
