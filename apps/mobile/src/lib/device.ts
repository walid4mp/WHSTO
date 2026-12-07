import { Platform } from "react-native";
import * as Device from "expo-device";
/** اسم الجهاز لعرضه في قائمة الجلسات */
export const deviceName = () => [Device.manufacturer, Device.modelName].filter(Boolean).join(" ").slice(0, 80) || Platform.OS;
