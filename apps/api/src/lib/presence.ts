import { and, eq, inArray, or } from "drizzle-orm";
import { db, schema } from "../db/index.js";
import { isPresent } from "./realtime.js";
import { social } from "./social-settings.js";

/**
 * حالة الاتصال كما يحق للمشاهد رؤيتها:
 *  - من أخفى «متصل الآن» يظهر بلا حالة (null) لا «غير متصل».
 *  - آخر ظهور متبادل: من أخفى آخر ظهوره لا يرى آخر ظهور الآخرين أيضاً.
 *  - الإدارة تستطيع تعطيل الميزة كلها (social.presence).
 *  - الحظر في أي اتجاه يخفي الحالة وآخر الظهور تماماً.
 *  - «متصل» يعني التطبيق في المقدمة على جهاز واحد على الأقل (isPresent).
 */
export async function presenceFor(viewer: string, ids: string[]) {
  const out = new Map<string, { online: boolean | null; lastSeenAt: Date | null; status?: { mode: "busy" | "dnd" | "calls" | null; text: string | null } }>();
  if (!ids.length) return out;
  const cfg = await social("social.presence");
  const all = [...new Set([...ids, viewer])];
  const others = ids.filter((x) => x !== viewer);
  const { restrictedViewerBy } = await import("./safety.js");
  const [settings, users, blocked, restrictedBy] = await Promise.all([
    db.select({ id: schema.userSettings.userId, on: schema.userSettings.showOnline, ls: schema.userSettings.showLastSeen, mode: schema.userSettings.presenceStatus, text: schema.userSettings.presenceText, until: schema.userSettings.presenceUntil }).from(schema.userSettings).where(inArray(schema.userSettings.userId, all)),
    db.select({ id: schema.users.id, lastSeenAt: schema.users.lastSeenAt }).from(schema.users).where(inArray(schema.users.id, ids)),
    others.length ? blockedWith(viewer, others) : Promise.resolve(new Set<string>()),
    others.length ? restrictedViewerBy(viewer, others) : Promise.resolve(new Set<string>()),
  ]);
  const s = (id: string) => settings.find((x) => x.id === id);
  const viewerShowsLastSeen = s(viewer)?.ls !== false;
  for (const id of ids) {
    // الحظر، أو أن صاحب الحالة قيّد المشاهد: لا حالة ولا آخر ظهور
    if (blocked.has(id) || restrictedBy.has(id)) { out.set(id, { online: null, lastSeenAt: null }); continue; }
    const st = s(id);
    const showOnline = cfg.enabled && st?.on !== false;
    const showLast = cfg.enabled && cfg.lastSeen && st?.ls !== false && (viewerShowsLastSeen || id === viewer);
    const on = showOnline ? isPresent(id) : null;
    // حالة يختارها صاحبها صراحة (مشغول/عدم الإزعاج/نص)؛ تنتهي تلقائياً عند presenceUntil
    const live = st && (!st.until || st.until.getTime() > Date.now());
    const mode = live && (st.mode === "busy" || st.mode === "dnd" || st.mode === "calls") ? st.mode : null;
    const text = live ? st.text ?? null : null;
    out.set(id, { online: on, lastSeenAt: showLast && !on ? users.find((u) => u.id === id)?.lastSeenAt ?? null : null, ...(cfg.enabled && (mode || text) ? { status: { mode, text } } : {}) });
  }
  return out;
}

/** من بينهم وبين المشاهد حظر في أي اتجاه */
export async function blockedWith(viewer: string, ids: string[]) {
  if (!ids.length) return new Set<string>();
  const B = schema.blocks;
  const rows = await db.select({ a: B.blockerId, b: B.blockedId }).from(B)
    .where(or(and(eq(B.blockerId, viewer), inArray(B.blockedId, ids)), and(eq(B.blockedId, viewer), inArray(B.blockerId, ids))));
  return new Set(rows.map((r) => (r.a === viewer ? r.b : r.a)));
}
