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
import { ListObjectsV2Command } from "@aws-sdk/client-s3";
import { api, fixture, getApp, makeUser, pngBuffer, readyMedia } from "./helpers.js";
import { abs, s3 } from "../src/lib/storage.js";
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
    const r = await app.inject({ method: "GET", url: `/v1/media/${m.id}/mp4`, headers: { range: "bytes=0-99" } });
    expect(r.statusCode).toBe(206);
    expect(r.rawPayload.length).toBe(100);
    expect(r.headers["content-range"]).toMatch(/^bytes 0-99\/\d+$/);
    const full = await app.inject({ method: "GET", url: `/v1/media/${m.id}/poster` });
    expect(full.statusCode).toBe(200);
    expect(full.headers["content-type"]).toBe("image/jpeg");
  });
});
