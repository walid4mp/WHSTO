/// <reference types="node" />
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ConfigContext, ExpoConfig } from "expo/config";

/**
 * إعدادات تعتمد على بيئة البناء (تُضبط في EAS أو محلياً):
 *  - WHSTO_API_URL: عنوان الخادم (يتجاوز extra.apiUrl في app.json)
 *  - WHSTO_DISTRIBUTION: "play" لنسخة Google Play (لا روابط دفع خارج المتجر)، وغير ذلك للنسخ المباشرة (APK)
 *  - GOOGLE_SERVICES_JSON: google-services.json لإشعارات Android (FCM)، بإحدى صيغتين:
 *      • متغير EAS من نوع File ← قيمته مسار الملف
 *      • متغير نصي يحمل محتوى JSON نفسه ← يُتحقق منه ويُكتب في ملف مؤقت خارج المستودع وقت البناء فقط
 *  (معرّف مشروع EAS ثابت في app.json ← extra.eas.projectId، ولا يُستبدل من البيئة)
 */
function googleServicesFile(raw: string | undefined, androidPackage: string | undefined): string | undefined {
  const v = raw?.trim();
  if (!v) return undefined;
  if (!v.startsWith("{")) return v; // مسار ملف (متغير EAS من نوع File أو مسار محلي)
  let json: { project_info?: { project_id?: string }; client?: Array<{ client_info?: { android_client_info?: { package_name?: string } } }> };
  try { json = JSON.parse(v); } catch { throw new Error("GOOGLE_SERVICES_JSON is not valid JSON (expected the content of google-services.json or a file path)"); }
  const pkgs = (json.client ?? []).map((c) => c.client_info?.android_client_info?.package_name);
  if (androidPackage && !pkgs.includes(androidPackage)) throw new Error(`GOOGLE_SERVICES_JSON has no client for package ${androidPackage}`);
  const file = path.join(os.tmpdir(), "whsto-google-services.json");
  fs.writeFileSync(file, v);
  return file;
}

export default ({ config }: ConfigContext): ExpoConfig => {
  const gs = googleServicesFile(process.env.GOOGLE_SERVICES_JSON, config.android?.package);
  return {
    ...(config as ExpoConfig),
    android: {
      ...config.android,
      ...(gs ? { googleServicesFile: gs } : {}),
    },
    extra: {
      ...config.extra,
      apiUrl: process.env.WHSTO_API_URL ?? config.extra?.apiUrl,
      distribution: process.env.WHSTO_DISTRIBUTION ?? config.extra?.distribution ?? "direct",
    },
  };
};
