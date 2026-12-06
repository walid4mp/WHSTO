import type { ConfigContext, ExpoConfig } from "expo/config";

/**
 * إعدادات تعتمد على بيئة البناء (تُضبط في EAS أو محلياً):
 *  - WHSTO_API_URL: عنوان الخادم (افتراضياً https://api.whsto.com)
 *  - GOOGLE_SERVICES_JSON: مسار google-services.json لإشعارات Android (FCM)
 *  (معرّف مشروع EAS ثابت في app.json ← extra.eas.projectId، ولا يُستبدل من البيئة)
 */
export default ({ config }: ConfigContext): ExpoConfig => ({
  ...(config as ExpoConfig),
  android: {
    ...config.android,
    ...(process.env.GOOGLE_SERVICES_JSON ? { googleServicesFile: process.env.GOOGLE_SERVICES_JSON } : {}),
  },
  extra: {
    ...config.extra,
    apiUrl: process.env.WHSTO_API_URL ?? config.extra?.apiUrl,
  },
});
