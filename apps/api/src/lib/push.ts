import { eq } from "drizzle-orm";
import { db, schema } from "../db/index.js";

/**
 * إرسال إشعارات فورية عبر Firebase Cloud Messaging (HTTP v1).
 * يتطلب FCM_PROJECT_ID و FCM_ACCESS_TOKEN_CMD أو حساب خدمة GOOGLE_APPLICATION_CREDENTIALS.
 * بدون إعداد: لا يُرسل شيء (الإشعارات داخل التطبيق تعمل عبر Socket.IO).
 */
export async function sendPush(userId: string, n: { type: string; data: unknown }) {
  const project = process.env.FCM_PROJECT_ID;
  if (!project || !process.env.GOOGLE_APPLICATION_CREDENTIALS) return;
  const tokens = await db.select().from(schema.pushTokens).where(eq(schema.pushTokens.userId, userId));
  if (!tokens.length) return;
  const { GoogleAuth } = await import("google-auth-library");
  const auth = new GoogleAuth({ scopes: ["https://www.googleapis.com/auth/firebase.messaging"] });
  const access = await auth.getAccessToken();
  for (const t of tokens) {
    const res = await fetch(`https://fcm.googleapis.com/v1/projects/${project}/messages:send`, {
      method: "POST", headers: { Authorization: `Bearer ${access}`, "Content-Type": "application/json" },
      body: JSON.stringify({ message: { token: t.token, data: { type: n.type, payload: JSON.stringify(n.data).slice(0, 3000) } } }),
    });
    if (res.status === 404 || res.status === 400) await db.delete(schema.pushTokens).where(eq(schema.pushTokens.id, t.id));
  }
}
