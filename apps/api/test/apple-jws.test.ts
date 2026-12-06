import { describe, it, expect, beforeAll } from "vitest";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { CompactSign, importPKCS8 } from "jose";
import { verifyAppleJws } from "../src/lib/payments.js";
import { api } from "./helpers.js";

/** يبني سلسلة شهادات حقيقية (جذر ← وسيطة ← طرفية) بـ OpenSSL لاختبار التحقق دون الاعتماد على الشبكة */
type Chain = { root: string; inter: string; leaf: string; leafKey: string };
function makeChain(dir: string, name: string, { leafOid = true } = {}): Chain {
  const f = (n: string) => path.join(dir, `${name}-${n}`);
  const ssl = (...a: string[]) => execFileSync("openssl", a, { stdio: "pipe" });
  for (const k of ["root", "inter", "leaf"]) ssl("ecparam", "-name", "prime256v1", "-genkey", "-noout", "-out", f(`${k}.key`));
  ssl("req", "-x509", "-new", "-key", f("root.key"), "-subj", `/CN=${name} Root`, "-days", "30", "-out", f("root.pem"), "-addext", "basicConstraints=critical,CA:TRUE", "-addext", "keyUsage=critical,keyCertSign");
  fs.writeFileSync(f("inter.ext"), "basicConstraints=critical,CA:TRUE\nkeyUsage=critical,keyCertSign\n1.2.840.113635.100.6.2.1=ASN1:NULL\n");
  fs.writeFileSync(f("leaf.ext"), `basicConstraints=critical,CA:FALSE\n${leafOid ? "1.2.840.113635.100.6.11.1=ASN1:NULL\n" : ""}`);
  ssl("req", "-new", "-key", f("inter.key"), "-subj", `/CN=${name} Intermediate`, "-out", f("inter.csr"));
  ssl("x509", "-req", "-in", f("inter.csr"), "-CA", f("root.pem"), "-CAkey", f("root.key"), "-CAcreateserial", "-days", "30", "-extfile", f("inter.ext"), "-out", f("inter.pem"));
  ssl("req", "-new", "-key", f("leaf.key"), "-subj", `/CN=${name} Leaf`, "-out", f("leaf.csr"));
  ssl("x509", "-req", "-in", f("leaf.csr"), "-CA", f("inter.pem"), "-CAkey", f("inter.key"), "-CAcreateserial", "-days", "30", "-extfile", f("leaf.ext"), "-out", f("leaf.pem"));
  const pkcs8 = execFileSync("openssl", ["pkcs8", "-topk8", "-nocrypt", "-in", f("leaf.key")]).toString();
  const read = (n: string) => fs.readFileSync(f(n), "utf8");
  return { root: read("root.pem"), inter: read("inter.pem"), leaf: read("leaf.pem"), leafKey: pkcs8 };
}
const der = (pem: string) => pem.replace(/-----[^-]+-----/g, "").replace(/\s+/g, "");
async function sign(payload: object, key: string, x5c: string[]) {
  return new CompactSign(new TextEncoder().encode(JSON.stringify(payload))).setProtectedHeader({ alg: "ES256", x5c }).sign(await importPKCS8(key, "ES256"));
}

describe("التحقق من رسائل Apple الموقعة", () => {
  let apple: Chain, attacker: Chain, noOid: Chain;
  beforeAll(() => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "whsto-apple-"));
    apple = makeChain(dir, "apple");
    attacker = makeChain(dir, "attacker");
    noOid = makeChain(dir, "nooid", { leafOid: false });
  });

  it("يقبل سلسلة صحيحة تنتهي بالجذر المثبَّت", async () => {
    const jws = await sign({ notificationType: "REFUND", notificationUUID: "u1" }, apple.leafKey, [der(apple.leaf), der(apple.inter), der(apple.root)]);
    expect((await verifyAppleJws(jws, apple.root)).notificationType).toBe("REFUND");
  });
  it("يرفض رسالة موقعة بسلسلة مهاجم (جذر مختلف)", async () => {
    const jws = await sign({ notificationType: "REFUND" }, attacker.leafKey, [der(attacker.leaf), der(attacker.inter), der(attacker.root)]);
    await expect(verifyAppleJws(jws, apple.root)).rejects.toMatchObject({ code: "invalid_apple_jws" });
  });
  it("يرفض الشهادة الطرفية المنفردة الموقعة ذاتياً", async () => {
    const jws = await sign({ notificationType: "REFUND" }, attacker.leafKey, [der(attacker.leaf)]);
    await expect(verifyAppleJws(jws, apple.root)).rejects.toMatchObject({ code: "invalid_apple_jws" });
  });
  it("يرفض شهادة طرفية بلا معرّف Apple حتى لو كانت السلسلة صحيحة", async () => {
    const jws = await sign({ notificationType: "REFUND" }, noOid.leafKey, [der(noOid.leaf), der(noOid.inter), der(noOid.root)]);
    await expect(verifyAppleJws(jws, noOid.root)).rejects.toMatchObject({ code: "invalid_apple_jws" });
  });
  it("يرفض الشهادات المنتهية", async () => {
    const jws = await sign({ notificationType: "REFUND" }, apple.leafKey, [der(apple.leaf), der(apple.inter), der(apple.root)]);
    await expect(verifyAppleJws(jws, apple.root, new Date(Date.now() + 90 * 86400_000))).rejects.toMatchObject({ code: "invalid_apple_jws" });
  });
  it("يرفض التحقق كلياً بدون جذر مهيأ، والـ webhook لا يعالج شيئاً", async () => {
    const jws = await sign({ notificationType: "REFUND" }, attacker.leafKey, [der(attacker.leaf), der(attacker.inter), der(attacker.root)]);
    await expect(verifyAppleJws(jws, undefined)).rejects.toMatchObject({ code: "apple_root_ca_not_configured" });
    const r = await api("POST", "/webhooks/apple", { body: { signedPayload: jws } });
    expect(r.status).toBe(503);
    expect(r.body.error.code).toBe("apple_root_ca_not_configured");
  });
});
