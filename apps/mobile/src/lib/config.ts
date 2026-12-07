import Constants from "expo-constants";
/** عنوان الخادم: EXPO_PUBLIC_API_URL للتطوير، وإلا القيمة في app.json (extra.apiUrl) */
const extra = (Constants.expoConfig?.extra ?? {}) as { apiUrl?: string; webUrl?: string };
export const API_URL = (process.env.EXPO_PUBLIC_API_URL ?? extra.apiUrl ?? "https://api.whsto.com").replace(/\/$/, "");
export const WEB_URL = (process.env.EXPO_PUBLIC_WEB_URL ?? extra.webUrl ?? "https://www.whsto.com").replace(/\/$/, "");
