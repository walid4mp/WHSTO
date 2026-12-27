/// <reference types="node" />
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ConfigContext, ExpoConfig } from "expo/config";

/**
 * GOOGLE_SERVICES_JSON: ملف google-services.json لإشعارات Android، مساراً أو محتوى JSON. لا يُحفظ في المستودع أبداً.
 * بدونه يُبنى التطبيق ويعمل كاملاً عدا إشعارات الهاتف. وWHSTO_API_URL يغيّر عنوان الخادم عند البناء.
 */
function googleServices(raw: string | undefined, pkg: string): string | undefined {
  const v = raw?.trim();
  if (!v) return undefined;
  let text: string;
  try { text = v.startsWith("{") ? v : fs.readFileSync(v, "utf8"); } catch { throw new Error("GOOGLE_SERVICES_JSON: file not found"); }
  let names: (string | undefined)[];
  try { names = ((JSON.parse(text) as { client?: { client_info?: { android_client_info?: { package_name?: string } } }[] }).client ?? []).map((c) => c.client_info?.android_client_info?.package_name); } catch { throw new Error("GOOGLE_SERVICES_JSON is not valid JSON"); }
  if (!names.includes(pkg)) throw new Error(`GOOGLE_SERVICES_JSON has no client for package ${pkg}: add the store app to the Firebase project`);
  if (!v.startsWith("{")) return path.resolve(v);
  const file = path.join(os.tmpdir(), "whsto-store-google-services.json");
  fs.writeFileSync(file, text, { mode: 0o600 });
  return file;
}
export default ({ config }: ConfigContext): ExpoConfig => {
  const file = googleServices(process.env.GOOGLE_SERVICES_JSON, config.android!.package!);
  return { ...(config as ExpoConfig), android: { ...config.android, ...(file ? { googleServicesFile: file } : {}) }, extra: { ...config.extra, /** بلا ملف Firebase لا تُعرض دعوة إلى إشعارات لن تصل */ push: !!file, apiUrl: process.env.WHSTO_API_URL ?? (config.extra as { apiUrl?: string } | undefined)?.apiUrl } };
};
