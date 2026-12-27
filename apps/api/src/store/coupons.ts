import { and, eq, ne, or, sql } from "drizzle-orm";
import type { CouponTerms } from "@whsto/store-api";
import type { Tx } from "../db/index.js";
import { conflict, notFound } from "../lib/errors.js";
import type { Buyer } from "./orders.js";
import { hasFeature } from "./plans.js";
import * as T from "./schema.js";

const C = T.coupons, O = T.orders;
export type CouponRow = typeof C.$inferSelect;
export const couponTerms = (c: CouponRow, currency: string): CouponTerms => ({ code: c.code, percent: c.percent, amount: c.amountMinor === null ? null : { amount: c.amountMinor, currency }, min: { amount: c.minMinor, currency } });

/** قسيمة سارية في المتجر (داخل سياقه). lock: عند الشراء، فلا يتجاوز زبونان معاً الحد الأقصى */
export async function liveCoupon(tx: Tx, storeId: string, code: string, lock = false) {
  const q = tx.select().from(C).where(and(eq(C.storeId, storeId), eq(C.code, code))), [c] = lock ? await q.for("update") : await q;
  // موقوفة أو غير موجودة: الرد نفسه
  if (!c?.active || !await hasFeature(tx, storeId, "coupons")) throw notFound("coupon_not_found");
  if (c.endsAt && c.endsAt.getTime() <= Date.now()) throw conflict("coupon_ended", undefined, { storeId });
  if (c.maxUses !== null && c.used >= c.maxUses) throw conflict("coupon_used_up", undefined, { storeId });
  return c;
}
/** مرة لكل زبون: بحسابه أو برقم هاتفه. الطلب الملغى لا يُحسب */
export async function takeCoupon(tx: Tx, storeId: string, code: string, who: Buyer, phone: string) {
  const c = await liveCoupon(tx, storeId, code, true), samePhone = sql`${O.address} ->> 'phone' = ${phone}`;
  const [old] = await tx.select({ id: O.id }).from(O).where(and(eq(O.storeId, storeId), eq(O.couponId, c.id), ne(O.status, "cancelled"), who.userId === null ? samePhone : or(eq(O.userId, who.userId), samePhone))).limit(1);
  if (old) throw conflict("coupon_once", undefined, { storeId });
  await tx.update(C).set({ used: sql`${C.used} + 1` }).where(eq(C.id, c.id));
  return c;
}
