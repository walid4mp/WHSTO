import { and, eq, isNull, sql } from "drizzle-orm";
import type { Tx } from "../db/index.js";
import * as T from "./schema.js";

const R = T.reviews;
/** داخل سياق المتجر: يعيد حساب متوسط المنتج (أو المتجر إن غاب المنتج) من التقييمات الظاهرة. القفل يسلسل رأيين في اللحظة نفسها، وهو «no key» لأن إدراج الرأي يمسك صف المتجر بمفتاحه الخارجي: القفل الكامل كان يوقع رأيين متزامنين في تعارض */
export async function refreshRating(tx: Tx, storeId: string, productId: string | null) {
  if (productId) await tx.select({ id: T.products.id }).from(T.products).where(eq(T.products.id, productId)).for("no key update");
  else await tx.select({ id: T.stores.id }).from(T.stores).where(eq(T.stores.id, storeId)).for("no key update");
  const [n] = await tx.select({ ratingSum: sql<number>`coalesce(sum(${R.rating}), 0)::int`, ratingCount: sql<number>`count(*)::int` }).from(R)
    .where(and(eq(R.storeId, storeId), productId ? eq(R.productId, productId) : isNull(R.productId), eq(R.hidden, false)));
  if (productId) await tx.update(T.products).set(n).where(eq(T.products.id, productId)); else await tx.update(T.stores).set(n).where(eq(T.stores.id, storeId));
}
