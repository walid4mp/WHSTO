import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { api, lastCode, makeUser, uniq } from "./helpers.js";
import { db, schema } from "../src/db/index.js";

async function userFrom(country: string) {
  const id = uniq(); const email = `c${id}@whsto.test`;
  const r = await api("POST", "/auth/register", { headers: { "cf-ipcountry": country }, body: { email, password: "Passw0rd!x", username: `c${id}`.slice(0, 30), displayName: `C ${id}`, birthDate: "1995-05-05", acceptTerms: true } });
  expect(r.status).toBe(200);
  await api("POST", "/auth/verify-contact", { token: r.body.accessToken, body: { code: lastCode(email) } });
  return { id: r.body.user.id as string, username: r.body.user.username as string, token: r.body.accessToken as string };
}

describe("حول الحساب: تاريخ ومكان الإنشاء", () => {
  it("يُسجَّل بلد التسجيل ولا يتغير، ويُخفى عن الجميع في الواجهة البرمجية عند طلب صاحبه", async () => {
    const a = await userFrom("DZ"); const b = await makeUser();
    const own = (await api("GET", `/users/${a.username}/about`, { token: a.token })).body.about;
    expect(own).toMatchObject({ signupCountry: "DZ", countryHidden: false, own: true });
    expect(new Date(own.createdAt).getTime()).toBeGreaterThan(Date.now() - 60_000);
    expect((await api("GET", `/users/${a.username}/about`, { token: b.token })).body.about.signupCountry).toBe("DZ");
    expect((await api("GET", `/users/${a.username}/about`)).body.about.signupCountry).toBe("DZ"); // الزائر غير المسجل

    // تغيير بلد الحساب العادي (طلبات الإدارة) لا يمس بلد الإنشاء، وقاعدة البيانات تمنع تعديله مباشرة
    await db.update(schema.users).set({ country: "FR" }).where(eq(schema.users.id, a.id));
    await expect(db.update(schema.users).set({ signupCountry: "FR" }).where(eq(schema.users.id, a.id))).rejects.toThrow();
    expect((await api("GET", `/users/${a.username}/about`, { token: b.token })).body.about.signupCountry).toBe("DZ");

    // الإخفاء: لا يُرسل البلد لغير صاحبه، ويبقى التاريخ ظاهراً دائماً
    expect((await api("PATCH", "/me/settings", { token: a.token, body: { hideSignupCountry: true } })).status).toBe(200);
    const other = (await api("GET", `/users/${a.username}/about`, { token: b.token })).body.about;
    expect(other).toMatchObject({ signupCountry: null, countryHidden: true });
    expect(other.createdAt).toBeTruthy();
    expect((await api("GET", `/users/${a.username}/about`, { token: a.token })).body.about.signupCountry).toBe("DZ");
    // لا يظهر في بيانات الملف الشخصي العامة أيضاً
    expect(JSON.stringify((await api("GET", `/users/${a.username}`, { token: b.token })).body)).not.toContain("signupCountry");
  });

  it("الحسابات القديمة بلا بلد تسجيل تعرض «غير معروف» (null)، والمحظور لا يرى الصفحة", async () => {
    const a = await makeUser(); const b = await makeUser();
    expect((await api("GET", `/users/${a.username}/about`, { token: b.token })).body.about.signupCountry).toBeNull();
    await api("POST", `/users/${b.id}/block`, { token: a.token });
    expect((await api("GET", `/users/${a.username}/about`, { token: b.token })).status).toBe(404);
  });
});

describe("زوار الملف الشخصي", () => {
  it("يسجل الزائر مع الوقت، لا يحتسب صاحب الحساب، ويدمج التكرار في اليوم نفسه، ويرسل إشعاراً واحداً", async () => {
    const owner = await makeUser(); const v1 = await makeUser(); const v2 = await makeUser();
    await api("GET", `/users/${owner.username}`, { token: owner.token }); // صاحب الحساب لا يُحتسب
    await api("GET", `/users/${owner.username}`, { token: v1.token });
    await api("GET", `/users/${owner.username}`, { token: v1.token }); // تكرار في اليوم نفسه
    await api("GET", `/users/${owner.username}`, { token: v2.token });
    const r = (await api("GET", "/me/profile-visitors", { token: owner.token })).body;
    expect(r.enabled).toBe(true);
    expect(r.total).toBe(2);
    expect(r.items.map((x: { id: string }) => x.id)).toEqual([v2.id, v1.id]); // الأحدث أولاً
    expect(r.items[0]).toMatchObject({ username: v2.username, displayName: expect.any(String) });
    expect(Date.parse(r.items[0].seenAt)).toBeGreaterThan(Date.now() - 60_000);
    const [u] = await db.select({ n: schema.users.profileViews }).from(schema.users).where(eq(schema.users.id, owner.id));
    expect(u.n).toBe(2);
    await new Promise((res) => setTimeout(res, 150));
    const notes = (await api("GET", "/notifications", { token: owner.token })).body.items.filter((n: { type: string }) => n.type === "profile_visit");
    expect(notes.length).toBe(2);
  });

  it("إيقاف سجل الزيارات: الزائر المتخفّي يُحتسب دون أن يظهر، وصاحب الحساب الموقِف لا يرى زواره", async () => {
    const owner = await makeUser(); const shy = await makeUser(); const blocked = await makeUser();
    await api("PATCH", "/me/settings", { token: shy.token, body: { profileVisits: false } });
    await api("GET", `/users/${owner.username}`, { token: shy.token });
    await api("GET", `/users/${owner.username}`, { token: blocked.token });
    await api("POST", `/users/${blocked.id}/block`, { token: owner.token });
    let r = (await api("GET", "/me/profile-visitors", { token: owner.token })).body;
    expect(r.total).toBe(2);
    expect(r.items).toEqual([]); // المتخفي والمحظور لا يظهران
    const notes = (await api("GET", "/notifications", { token: owner.token })).body.items.filter((n: { type: string; actor?: { id: string } }) => n.type === "profile_visit");
    expect(notes.some((n: { actorId?: string; actor?: { id: string } }) => (n.actor?.id ?? n.actorId) === shy.id)).toBe(false);
    await api("PATCH", "/me/settings", { token: owner.token, body: { profileVisits: false } });
    r = (await api("GET", "/me/profile-visitors", { token: owner.token })).body;
    expect(r).toMatchObject({ enabled: false, items: [] });
  });
});
