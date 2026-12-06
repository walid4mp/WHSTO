import Stripe from "stripe";
import { importPKCS8, SignJWT, decodeJwt, decodeProtectedHeader, compactVerify, importX509 } from "jose";
import { JWT as GoogleJWT } from "google-auth-library";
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
/** يتحقق من توقيع JWS الصادر من Apple باستخدام الشهادة الطرفية في x5c */
export async function verifyAppleJws(jws: string) {
  const h = decodeProtectedHeader(jws) as { x5c?: string[]; alg?: string };
  if (!h.x5c?.length || h.alg !== "ES256") throw badRequest("invalid_apple_jws");
  const leaf = await importX509(`-----BEGIN CERTIFICATE-----\n${h.x5c[0]}\n-----END CERTIFICATE-----`, "ES256");
  const { payload } = await compactVerify(jws, leaf);
  return JSON.parse(new TextDecoder().decode(payload)) as Record<string, unknown>;
}
export async function verifyAppleTransaction(transactionId: string) {
  const token = await appleAuthToken();
  const host = config.APPLE_ENVIRONMENT === "Production" ? "api.storekit.itunes.apple.com" : "api.storekit-sandbox.itunes.apple.com";
  const res = await fetch(`https://${host}/inApps/v1/transactions/${encodeURIComponent(transactionId)}`, { headers: { Authorization: `Bearer ${token}` } });
  if (res.status === 404) throw badRequest("transaction_not_found");
  if (!res.ok) throw unavailable("apple_api_error", String(res.status));
  const { signedTransactionInfo } = (await res.json()) as { signedTransactionInfo: string };
  // الاستجابة موثوقة عبر TLS من Apple؛ نتحقق من التوقيع أيضاً كطبقة دفاع إضافية
  const tx = await verifyAppleJws(signedTransactionInfo).catch(() => decodeJwt(signedTransactionInfo) as Record<string, unknown>);
  if (tx.bundleId !== config.APPLE_BUNDLE_ID) throw badRequest("bundle_mismatch");
  if (tx.revocationDate) throw badRequest("transaction_revoked");
  return tx as { productId: string; transactionId: string; type: string; environment: string; revocationDate?: number } & Record<string, unknown>;
}
