/**
 * التخزين الدائم المتوافق مع S3: يُشغَّل خادم S3 حقيقي محلياً (s3rver) ويُتحقق من أن الملفات
 * تُرفع إليه وتُحذف من القرص المحلي، وأنها تُقدَّم منه بعد ذلك (مع Range للفيديو)، وأن الحذف يزيلها.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const S3 = vi.hoisted(() => {
  const port = 4569 + Math.floor(Math.random() * 400);
  Object.assign(process.env, {
    S3_BUCKET: "whsto-test", S3_ENDPOINT: `http://127.0.0.1:${port}`, S3_REGION: "us-east-1",
    S3_ACCESS_KEY_ID: "S3RVER", S3_SECRET_ACCESS_KEY: "S3RVER",
  });
  return { port };
});

import S3rver from "s3rver";
import { ListObjectsV2Command, PutObjectCommand, DeleteObjectsCommand } from "@aws-sdk/client-s3";
import { api, fixture, getApp, makeUser, pngBuffer, readyMedia } from "./helpers.js";
import { abs, s3, storageHealth } from "../src/lib/storage.js";
import { db, schema } from "../src/db/index.js";
import { eq } from "drizzle-orm";

let server: S3rver;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "s3rver-"));
const keysUnder = async (prefix: string) => ((await s3!.send(new ListObjectsV2Command({ Bucket: "whsto-test", Prefix: prefix }))).Contents ?? []).map((o) => o.Key!);

beforeAll(async () => {
  server = new S3rver({ port: S3.port, address: "127.0.0.1", silent: true, directory: dir, configureBuckets: [{ name: "whsto-test", configs: [] }] });
  await server.run();
});
afterAll(async () => { await server.close(); fs.rmSync(dir, { recursive: true, force: true }); });

describe("التخزين الدائم (S3)", () => {
  it("صورة: تُرفع النسخ إلى الحاوية، ويُحذف المجلد المحلي، وتُقدَّم من الحاوية ثم تُحذف منها", async () => {
    expect(s3).not.toBeNull();
    const a = await makeUser();
    const m = await readyMedia(a.token, await pngBuffer(400, 300), "p.png");
    expect(m.status).toBe("ready");
    const [row] = await db.select().from(schema.media).where(eq(schema.media.id, m.id));
    const folder = row.storageKey.replace(/\/[^/]+$/, "");
    expect(fs.existsSync(abs(folder))).toBe(false);
    expect((await keysUnder(`${folder}/`)).sort()).toEqual([`${folder}/lg.webp`, `${folder}/md.webp`, row.storageKey, `${folder}/sm.webp`].sort());
    const app = await getApp();
    const f = await app.inject({ method: "GET", url: `/v1/media/${m.id}/sm` });
    expect(f.statusCode).toBe(200);
    expect(f.headers["content-type"]).toBe("image/webp");
    expect(f.rawPayload.subarray(8, 12).toString()).toBe("WEBP");
    expect((await api("DELETE", `/media/${m.id}`, { token: a.token })).status).toBe(200);
    expect(await keysUnder(`${folder}/`)).toEqual([]);
  });

  it("فيديو: يُقدَّم من الحاوية مع دعم Range", async () => {
    const a = await makeUser();
    const m = await readyMedia(a.token, fixture("clip.mp4"), "clip.mp4");
    expect(m.status).toBe("ready");
    const app = await getApp();
    // المشغّل (طلب Range) يُحوَّل إلى رابط موقّع من الحاوية مباشرة، فيُبث الفيديو دون المرور بالخادم
    const r = await app.inject({ method: "GET", url: `/v1/media/${m.id}/mp4`, headers: { range: "bytes=0-99" } });
    expect(r.statusCode).toBe(302);
    const loc = String(r.headers.location);
    expect(loc).toContain(`http://127.0.0.1:${S3.port}/whsto-test/`);
    expect(loc).toMatch(/X-Amz-Signature=/);
    const direct = await fetch(loc, { headers: { range: "bytes=0-99" } });
    expect(direct.status).toBe(206);
    expect((await direct.arrayBuffer()).byteLength).toBe(100);
    // التحميل العادي (بلا Range) يبقى عبر الخادم مع دعم Range عند الحاجة
    const whole = await app.inject({ method: "GET", url: `/v1/media/${m.id}/mp4` });
    expect(whole.statusCode).toBe(200);
    expect(whole.headers["content-type"]).toBe("video/mp4");
    const full = await app.inject({ method: "GET", url: `/v1/media/${m.id}/poster` });
    expect(full.statusCode).toBe(200);
    expect(full.headers["content-type"]).toBe("image/jpeg");
  });

  it("فحص التخزين: يكتب ملفاً صغيراً ويقرؤه ويحذفه دون أن يترك أثراً", async () => {
    const h = await storageHealth(0);
    expect(h).toMatchObject({ driver: "s3", ok: true, write: true, read: true, delete: true });
    expect(h).not.toHaveProperty("errors");
    expect(await keysUnder("health/")).toEqual([]);
  });

  describe("مفتاح لا يملك صلاحية الكتابة (Access Denied)", () => {
    const denied = () => Object.assign(new Error("Access Denied"), { name: "AccessDenied", $metadata: { httpStatusCode: 403 } });
    const realSend = s3!.send.bind(s3!) as (c: unknown) => Promise<unknown>;
    const deny = (types: unknown[]) => vi.spyOn(s3!, "send").mockImplementation(((c: unknown) =>
      types.some((T) => c instanceof (T as new (...a: never[]) => unknown)) ? Promise.reject(denied()) : realSend(c)) as never);

    it("الرفع يفشل بسبب واضح (storage_unavailable) لا بـ«ملف غير صالح»، والفحص يحدد الخطوة", async () => {
      const spy = deny([PutObjectCommand]);
      try {
        const a = await makeUser();
        const m = await readyMedia(a.token, await pngBuffer(64, 64), "d.png");
        expect(m.status).toBe("failed");
        expect(m.failReason).toBe("storage_unavailable");
        const [row] = await db.select().from(schema.media).where(eq(schema.media.id, m.id));
        expect(row.error).toMatch(/^storage: Access Denied \[AccessDenied \(403\)\]$/);
        // القراءة مسموحة: الملف غير موجود (لم يُكتب) فالرد 404 لا 403
        const h = await storageHealth(0);
        expect(h).toMatchObject({ driver: "s3", ok: false, write: false, read: true });
        expect(h).toHaveProperty("errors.write", "AccessDenied (403)");
        expect(JSON.stringify(h)).not.toMatch(/S3RVER|whsto-test|127\.0\.0\.1/);
      } finally { spy.mockRestore(); }
    });

    it("حذف الوسيط ينجح للمستخدم حتى إن تعذّر حذف الملف من الحاوية", async () => {
      const a = await makeUser();
      const m = await readyMedia(a.token, await pngBuffer(64, 64), "k.png");
      expect(m.status).toBe("ready");
      const spy = deny([DeleteObjectsCommand]);
      try {
        expect((await api("DELETE", `/media/${m.id}`, { token: a.token })).status).toBe(200);
        expect((await api("GET", `/media/${m.id}`, { token: a.token })).status).toBe(404);
        const app = await getApp();
        expect((await app.inject({ method: "GET", url: `/v1/media/${m.id}/sm` })).statusCode).toBe(404);
      } finally { spy.mockRestore(); }
      // فحص جديد بعد زوال المنع يعود سليماً
      expect(await storageHealth(0)).toMatchObject({ ok: true });
    });
  });
});
