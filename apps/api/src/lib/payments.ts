import Stripe from "stripe";
import { importPKCS8, SignJWT, decodeJwt, decodeProtectedHeader, compactVerify, importX509 } from "jose";
import { JWT as GoogleJWT } from "google-auth-library";
import { X509Certificate } from "node:crypto";
import { config } from "../config.js";
import { unavailable, badRequest } from "./errors.js";

// ───────── Stripe (مدفوعات الويب) ─────────
let stripe: Stripe | null = null;
export function getStripe() {
  if (!config.STRIPE_SECRET_KEY) throw unavailable("stripe_not_configured", "STRIPE_SECRET_KEY is required");
  stripe ??= new Stripe(config.STRIPE_SECRET_KEY);
  return stripe;
}
export function verifyStripeEvent(raw: Buffer, signature: string | undefined) {
  if (!config.STRIPE_WEBHOOK_SECRET) throw unavailable("stripe_webhook_not_configured");
  if (!signature) throw badRequest("missing_signature");
  try { return getStripe().webhooks.constructEvent(raw, signature, config.STRIPE_WEBHOOK_SECRET); }
  catch { throw badRequest("invalid_signature"); }
}

// ───────── Google Play Billing ─────────
export async function verifyGooglePurchase(productId: string, purchaseToken: string) {
  if (!config.GOOGLE_PLAY_PACKAGE_NAME || !config.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON) throw unavailable("google_play_not_configured");
  const sa = JSON.parse(config.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON);
  const client = new GoogleJWT({ email: sa.client_email, key: sa.private_key, scopes: ["https://www.googleapis.com/auth/androidpublisher"] });
  const base = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${config.GOOGLE_PLAY_PACKAGE_NAME}/purchases/products/${encodeURIComponent(productId)}/tokens/${encodeURIComponent(purchaseToken)}`;
  const res = await client.request<{ purchaseState: number; consumptionState: number; acknowledgementState: number; orderId: string; purchaseType?: number }>({ url: base });
  const d = res.data;
  // purchaseState: 0 = مكتمل، 1 = ملغى، 2 = معلق
  if (d.purchaseState !== 0) throw badRequest("purchase_not_completed");
  return {
    data: d as unknown as Record<string, unknown>,
    isTest: d.purchaseType === 0,
    consume: async () => { await client.request({ url: `${base}:consume`, method: "POST" }); },
  };
}

// ───────── Apple App Store Server API ─────────
async function appleAuthToken() {
  if (!config.APPLE_ISSUER_ID || !config.APPLE_KEY_ID || !config.APPLE_PRIVATE_KEY || !config.APPLE_BUNDLE_ID) throw unavailable("apple_iap_not_configured");
  const key = await importPKCS8(config.APPLE_PRIVATE_KEY.replace(/\\n/g, "\n"), "ES256");
  return new SignJWT({ bid: config.APPLE_BUNDLE_ID }).setProtectedHeader({ alg: "ES256", kid: config.APPLE_KEY_ID, typ: "JWT" })
    .setIssuer(config.APPLE_ISSUER_ID).setIssuedAt().setExpirationTime("10m").setAudience("appstoreconnect-v1").sign(key);
}
// ───────── التحقق من رسائل Apple الموقعة (JWS) ─────────
// معرّفات Apple داخل الشهادات (DER) وفق إرشادات App Store Server API:
// الشهادة الطرفية 1.2.840.113635.100.6.11.1 والوسيطة 1.2.840.113635.100.6.2.1
const APPLE_LEAF_OID = Buffer.from("060a2a864886f76364060b01", "hex");
const APPLE_INTERMEDIATE_OID = Buffer.from("060a2a864886f76364060201", "hex");

function loadRoot(value: string) {
  const v = value.trim();
  return new X509Certificate(v.includes("BEGIN CERTIFICATE") ? v : Buffer.from(v, "base64"));
}

/**
 * يتحقق من توقيع JWS الصادر من Apple **ومن سلسلة الشهادات حتى جذر Apple المثبَّت**.
 * لا يكفي التحقق بالشهادة المرفقة وحدها (أي طرف يستطيع توقيع رسالة بشهادته الخاصة)،
 * لذلك نرفض الطلب كلياً إذا لم يُهيأ الجذر APPLE_ROOT_CA_G3.
 */
export async function verifyAppleJws(jws: string, rootValue: string | undefined = config.APPLE_ROOT_CA_G3, now = new Date()) {
  if (!rootValue) throw unavailable("apple_root_ca_not_configured", "APPLE_ROOT_CA_G3 is required to verify Apple signatures");
  const h = decodeProtectedHeader(jws) as { x5c?: string[]; alg?: string };
  if (!h.x5c || h.x5c.length < 2 || h.alg !== "ES256") throw badRequest("invalid_apple_jws");
  let chain: X509Certificate[];
  try { chain = h.x5c.map((c) => new X509Certificate(Buffer.from(c, "base64"))); } catch { throw badRequest("invalid_apple_jws"); }
  const root = loadRoot(rootValue);
  const [leaf, intermediate] = chain;
  const valid = (c: X509Certificate) => new Date(c.validFrom) <= now && now <= new Date(c.validTo);
  const ok =
    chain.every(valid) && valid(root) &&
    leaf.checkIssued(intermediate) && leaf.verify(intermediate.publicKey) &&
    intermediate.checkIssued(root) && intermediate.verify(root.publicKey) &&
    // إن أُرفق الجذر في السلسلة فيجب أن يطابق الجذر المثبَّت تماماً
    (chain.length < 3 || chain[2].fingerprint256 === root.fingerprint256) &&
    leaf.raw.includes(APPLE_LEAF_OID) && intermediate.raw.includes(APPLE_INTERMEDIATE_OID);
  if (!ok) throw badRequest("invalid_apple_jws");
  const key = await importX509(leaf.toString(), "ES256");
  const { payload } = await compactVerify(jws, key).catch(() => { throw badRequest("invalid_apple_jws"); });
  return JSON.parse(new TextDecoder().decode(payload)) as Record<string, unknown>;
}
export async function verifyAppleTransaction(transactionId: string) {
  const token = await appleAuthToken();
  const host = config.APPLE_ENVIRONMENT === "Production" ? "api.storekit.itunes.apple.com" : "api.storekit-sandbox.itunes.apple.com";
  const res = await fetch(`https://${host}/inApps/v1/transactions/${encodeURIComponent(transactionId)}`, { headers: { Authorization: `Bearer ${token}` } });
  if (res.status === 404) throw badRequest("transaction_not_found");
  if (!res.ok) throw unavailable("apple_api_error", String(res.status));
  const { signedTransactionInfo } = (await res.json()) as { signedTransactionInfo: string };
  // الاستجابة تصل مباشرة من خادم Apple عبر TLS؛ ونتحقق من السلسلة أيضاً عند تهيئة الجذر
  const tx = config.APPLE_ROOT_CA_G3 ? await verifyAppleJws(signedTransactionInfo) : (decodeJwt(signedTransactionInfo) as Record<string, unknown>);
  if (tx.bundleId !== config.APPLE_BUNDLE_ID) throw badRequest("bundle_mismatch");
  if (tx.revocationDate) throw badRequest("transaction_revoked");
  return tx as { productId: string; transactionId: string; type: string; environment: string; revocationDate?: number } & Record<string, unknown>;
}
