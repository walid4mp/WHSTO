import { z } from "zod";
/** ترقيم بالمؤشر: المؤشر = createdAt|id بترميز base64url */
export const pageQuery = z.object({
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export function encodeCursor(date: Date, id: string) {
  return Buffer.from(`${date.toISOString()}|${id}`).toString("base64url");
}
export function decodeCursor(c?: string): { date: Date; id: string } | null {
  if (!c) return null;
  try {
    const [d, id] = Buffer.from(c, "base64url").toString().split("|");
    const date = new Date(d);
    if (isNaN(date.getTime()) || !/^[0-9a-f-]{36}$/.test(id)) return null;
    return { date, id };
  } catch { return null; }
}
export function page<T extends { createdAt: Date; id: string }>(rows: T[], limit: number) {
  const hasMore = rows.length > limit;
  const items = hasMore ? rows.slice(0, limit) : rows;
  const last = items[items.length - 1];
  return { items, nextCursor: hasMore && last ? encodeCursor(last.createdAt, last.id) : null };
}
