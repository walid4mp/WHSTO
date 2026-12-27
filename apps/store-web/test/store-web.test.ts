import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { MerchantProduct } from "@whsto/store-api";
import { accentOf, ACCENTS, blankDraft, blankVariant, changed, contrast, fromProduct, inkOn, join, kmBetween, phoneOf, pick, rough, slugify, STRINGS, toInput, translate } from "@whsto/store-shared";
import { deliveryPlaces, distanceKm, findWilayas, toggleCommune, toggleWilaya, wilayaOf, wilayaState, zoneNames } from "@whsto/store-shared/place";
import { discountOf } from "@whsto/store-api";
import { COUPON, couponInput } from "@whsto/store-shared";
import { qrPath } from "@whsto/store-shared/qr";
import { safeNext } from "../src/lib/auth";

describe("النصوص", () => {
  it("كل نص موجود بالثلاث لغات وبالمتغيرات نفسها", () => {
    const vars = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join();
    for (const [k, v] of Object.entries(STRINGS)) { expect([k, v.length, v.every((s) => s.trim())]).toEqual([k, 3, true]); expect([k, new Set(v.map(vars)).size]).toEqual([k, 1]); }
  });
  it("المتغيرات تُستبدل دون تفسير رموز خاصة", () => expect(translate("en", "market.results", { q: "$& {q}" })).toBe("Results for “$& {q}”"));
  it("لكل خطأ يرميه خادم المتجر رسالة", () => {
    const dir = new URL("../../api/src/store/", import.meta.url), files = [...readdirSync(dir).filter((f) => f.endsWith(".ts")), ...readdirSync(new URL("routes/", dir)).filter((f) => f !== "admin.ts").map((f) => `routes/${f}`)];
    const codes = new Set(files.flatMap((f) => [...readFileSync(new URL(f, dir), "utf8").matchAll(/(?:badRequest|conflict|forbidden|notFound)\("(\w+)"/g)].map((m) => m[1])));
    // لا تصل إليها الواجهة: قيم تختارها من قوائم، أو عناصر اختفت من صفحة قديمة (رسالة عامة تكفي)
    const generic = ["duplicate_item", "unknown_currency", "unknown_country", "invalid_cursor", "duplicate_media", "invalid_media", "invalid_category", "store_not_active", "owner_cannot_leave", "member_not_found", "member_limit_reached", "address_not_found", "invite_not_found", "variant_not_found", "stock_too_large", "close_stores_first", "finish_orders_first", "duplicate_store", "rate_not_found", "plans_not_ready", "trial_is_free", "plan_request_decided", "plan_request_not_found"];
    expect([...codes].filter((c) => !(`err.${c}` in STRINGS) && !generic.includes(c))).toEqual([]);
  });
});
describe("أدوات", () => {
  it("العودة بعد الدخول إلى مسار داخلي فقط", () => {
    expect(safeNext("/sell/new?x=1")).toBe("/sell/new?x=1");
    for (const bad of [null, "", "https://evil.example", "//evil.example", "/\\evil.example", "javascript:alert(1)", "/a\n//b"]) expect(safeNext(bad)).toBe("/");
  });
  it("الكتابة على اللافتة مقروءة فوق أي لون", () => {
    for (const c of [...ACCENTS, "#ffffff", "#000000", "#808080", "#ff0000", "#00ff00"]) expect(contrast(c, inkOn(c))).toBeGreaterThanOrEqual(3.9);
    expect(accentOf({ slug: "abc", theme: {} })).toBe(accentOf({ slug: "abc", theme: {} }));
  });
  it("الرابط من الاسم، واللغة البديلة", () => { expect(slugify("  Café Léa -- 21 ")).toBe("cafe-lea-21"); expect(slugify("متجر")).toBe(""); expect(pick({ fr: "Robe" }, "ar", "en")).toBe("Robe"); });
});
describe("محرر المنتج", () => {
  const money = (amount: number) => ({ amount, currency: "TND" });
  const p: MerchantProduct = { id: "p", status: "active", moderation: "ok", moderationReason: null, type: "physical", title: { ar: "قميص" }, description: {}, categoryId: null, images: [], createdAt: "", updatedAt: "",
    variants: [{ id: "a", sku: null, options: { اللون: "أحمر", المقاس: "M" }, price: money(12500), compareAt: null, stock: 4, trackStock: true, weightG: null, active: true }, { id: "b", sku: "B", options: { المقاس: "L", اللون: "أحمر" }, price: money(13000), compareAt: money(15000), stock: 0, trackStock: true, weightG: null, active: false }] };
  it("فتح منتج وحفظه بلا تعديل لا يرسل شيئاً", () => {
    const a = toInput(fromProduct(p), "TND"), b = toInput(fromProduct(structuredClone(p)), "TND");
    if (!("input" in a) || !("input" in b)) throw new Error("invalid");
    a.input.variants.forEach((v, i) => expect(changed(v.fields, b.input.variants[i].fields)).toEqual({}));
    expect(a.input.variants.map((v) => [v.fields.price, v.fields.compareAt])).toEqual([[12500, null], [13000, 15000]]);
  });
  it("يكشف الأخطاء قبل الإرسال ويحدد النوع", () => {
    const d = blankDraft(), v = d.variants[0], bad = (x: object, title = "x") => { const r = toInput({ ...d, title: { ar: title }, ...x }, "DZD"); return "problem" in r ? r.problem : "ok"; };
    expect(bad({}, " ")).toBe("title_required"); expect(bad({})).toBe("price_invalid");
    expect(bad({ variants: [{ ...v, price: "١٢٫٥٠" }] })).toBe("ok");
    expect(bad({ variants: [{ ...v, price: "10", compareAt: "10" }] })).toBe("compare_at_must_exceed_price");
    expect(bad({ variants: [{ ...v, price: "10", stock: "-1" }] })).toBe("stock_invalid");
    expect(bad({ options: [""], variants: [{ ...v, price: "10" }] })).toBe("option_name_required");
    const two = [{ ...blankVariant(["M"]), price: "1" }, { ...blankVariant([" M "]), price: "2" }];
    expect(bad({ options: ["المقاس"], variants: two })).toBe("duplicate_options"); expect(bad({ options: ["المقاس"], variants: [{ ...two[0], active: false }, two[1]] })).toBe("ok");
    expect(bad({ options: ["المقاس"], variants: [{ ...v, price: "1" }] })).toBe("option_value_required");
  });
});
describe("الأماكن", () => {
  const w = (n: number) => wilayaOf(n)!;
  it("اختيار الولايات والبلديات: الكاملة برمزها، ونزع بلدية يبقي أخواتها", () => {
    const all = toggleWilaya([3101], w(16)); expect([all, wilayaState(all, w(16)), wilayaState(all, w(31)), wilayaState(all, w(9))]).toEqual([[3101, 16], "all", "some", "none"]);
    const less = toggleCommune(all, 1621); expect([less.includes(16), less.includes(1621), less.length]).toEqual([false, false, w(16).communes.length]);
    expect(toggleCommune(less, 1621)).toEqual([3101, 16]); // عادت كاملة
    expect(toggleWilaya(toggleWilaya(less, w(16)), w(16))).toEqual([3101]); expect(toggleCommune([3101], 3101)).toEqual([]);
    expect(zoneNames([16, 3101], "ar")).toEqual(["ولاية الجزائر", "بلدية وهران"]);
  });
  it("البحث يتجاهل الهمزات والحركات ويجد الولاية من بلديتها", () => { expect(findWilayas("ادرار").map((x) => x.code)).toContain(1); expect(findWilayas("bejaia").map((x) => x.code)).toEqual([6]); expect(findWilayas("باب الزوار").map((x) => x.code)).toEqual([16]); expect(findWilayas("zzz")).toEqual([]); });
  it("الهاتف كما يُكتب في الجزائر", () => { expect([phoneOf("DZ", "0555 12-34.56"), phoneOf("DZ", "٠٥٥٥١٢٣٤٥٦"), phoneOf("DZ", "00213555123456"), phoneOf("FR", "0612345678")]).toEqual(["+213555123456", "+213555123456", "+213555123456", "0612345678"]); });
  it("المسافة كما على الخادم، والمرسل إليه تقريبي", () => { const a = { lat: 36.7538, lng: 3.0588 }, b = { lat: 35.6971, lng: -0.6308 }; expect(kmBetween(a, b)).toBe(distanceKm(a, b)); expect(rough({ lat: 36.72065, lng: 3.18537 })).toEqual({ lat: 36.72, lng: 3.19 }); });
  it("ضم ناتج join إلى غيره لا يعزله مرتين", () => { const place = join(["باب الزوار", "الجزائر"], "ar"); expect(join([place, null], "ar")).toBe(place); expect(join([place, "قرب المحطة"], "ar")).toBe(`${place}، \u2068قرب المحطة\u2069`); });
  it("أماكن التوصيل", () => { const r = (zones: number[], kind: "home" | "pickup" = "home", countries = ["DZ"]) => ({ id: "", name: "", kind, countries, zones, price: { amount: 0, currency: "DZD" }, freeOver: null, minDays: null, maxDays: null }), t = (k: string) => k; expect(deliveryPlaces([r([9]), r([], "pickup")], "fr", t).names).toEqual(["Blida"]); expect(deliveryPlaces([r([9]), r([])], "fr", t).all).toBe(true); });
});
describe("القسائم ورمز QR", () => {
  it("ما يكتبه البائع يصير قسيمة، والخطأ له رمز", () => {
    const f = { ...COUPON, code: "Ramadan-20", value: "٢٠" };
    expect(couponInput({ ...f, min: "1500", max: "50", days: "7" }, "DZD", 0)).toEqual({ code: "RAMADAN20", percent: 20, amount: null, min: 150000, maxUses: 50, endsAt: "1970-01-08T00:00:00.000Z" });
    expect(couponInput({ ...f, kind: "amount", value: "300" }, "DZD")).toMatchObject({ percent: null, amount: 30000, min: 0, maxUses: null, endsAt: null });
    const code = (x: object) => { try { couponInput({ ...f, ...x }, "DZD"); return null; } catch (e) { return e; } };
    expect([code({ code: "عرض" }), code({ code: "A" }), code({ value: "0" }), code({ value: "91" }), code({ value: "2.5" }), code({ value: "" }), code({ kind: "amount", value: "0" }), code({ max: "0" }), code({ min: "x" })])
      .toEqual(["coupon_format", "coupon_format", "coupon_value", "coupon_value", "coupon_value", "coupon_value", "coupon_value", "coupon_uses", "price_invalid"]);
    expect(discountOf({ code: "A", percent: 20, amount: null, min: { amount: 0, currency: "DZD" } }, 129900, "DZD")).toBe(25900);
  });
  it("الرمز مربع بهامش", () => { const q = qrPath("https://store.whsto.com/s/abc"); expect(q.size).toBeGreaterThan(28); expect(q.d.startsWith("M4 4h1v1h-1z")).toBe(true); });
});
