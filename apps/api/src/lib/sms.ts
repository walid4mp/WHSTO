import { config, isProd } from "../config.js";
import { AppError } from "./errors.js";

/** مزوّد الرسائل القصيرة: Twilio عند توفر المفاتيح، وإلا سجل محلي في التطوير فقط */
export const devSmsOutbox = new Map<string, string>();
export async function sendSms(to: string, code: string, locale = "ar") {
  const body = locale === "en" ? `WHSTO code: ${code}` : locale === "fr" ? `Code WHSTO : ${code}` : `رمز WHSTO: ${code}`;
  const sid = process.env.TWILIO_ACCOUNT_SID, token = process.env.TWILIO_AUTH_TOKEN, from = process.env.TWILIO_FROM;
  if (sid && token && from) {
    const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
      method: "POST",
      headers: { Authorization: "Basic " + Buffer.from(`${sid}:${token}`).toString("base64"), "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ To: to, From: from, Body: body }),
    });
    if (!res.ok) { console.error(`[sms] delivery failed: HTTP ${res.status}`); throw new AppError(503, "sms_delivery_failed"); }
    return;
  }
  // لا يوجد مزوّد رسائل قصيرة في الإنتاج: خطأ واضح بدل خطأ داخلي
  if (isProd) throw new AppError(503, "sms_unavailable");
  devSmsOutbox.set(to, code);
  if (config.NODE_ENV === "development") console.log(`[sms:log] → ${to} | ${body}`);
}
