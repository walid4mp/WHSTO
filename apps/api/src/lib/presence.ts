import { inArray } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { isOnline } from "./realtime.js";
import { social } from "./social-settings.js";

/**
 * حالة الاتصال كما يحق للمشاهد رؤيتها:
 *  - من أخفى «متصل الآن» يظهر بلا حالة (null) لا «غير متصل».
 *  - آخر ظهور متبادل: من أخفى آخر ظهوره لا يرى آخر ظهور الآخرين أيضاً.
 *  - الإدارة تستطيع تعطيل الميزة كلها (social.presence).
 */
export async function presenceFor(viewer: string, ids: string[]) {
  const out = new Map<string, { online: boolean | null; lastSeenAt: Date | null }>();
  if (!ids.length) return out;
  const cfg = await social("social.presence");
  const all = [...new Set([...ids, viewer])];
  const [settings, users] = await Promise.all([
    db.select({ id: schema.userSettings.userId, on: schema.userSettings.showOnline, ls: schema.userSettings.showLastSeen }).from(schema.userSettings).where(inArray(schema.userSettings.userId, all)),
    db.select({ id: schema.users.id, lastSeenAt: schema.users.lastSeenAt }).from(schema.users).where(inArray(schema.users.id, ids)),
  ]);
  const s = (id: string) => settings.find((x) => x.id === id);
  const viewerShowsLastSeen = s(viewer)?.ls !== false;
  for (const id of ids) {
    const st = s(id);
    const showOnline = cfg.enabled && st?.on !== false;
    const showLast = cfg.enabled && cfg.lastSeen && st?.ls !== false && (viewerShowsLastSeen || id === viewer);
    const on = showOnline ? isOnline(id) : null;
    out.set(id, { online: on, lastSeenAt: showLast && !on ? users.find((u) => u.id === id)?.lastSeenAt ?? null : null });
  }
  return out;
}
