import * as Device from "expo-device";
import { router, type Href } from "expo-router";
/** وجهة ما بعد الدخول: مسار داخلي فقط */
export const safeNext = (n?: string) => (n && /^\/(?![/\\])[^\u0000-\u001f\\]*$/.test(n) ? n : "/");
export const goNext = (n?: string) => router.dismissTo(safeNext(n) as Href);
export const deviceName = () => `WHSTO STORE (${Device.modelName ?? Device.osName ?? "app"})`.slice(0, 60);
