/** نسخة الويب من التطبيق: النغمات المخصصة من ملفات الجهاز متاحة في الموقع وفي تطبيق الهاتف فقط */
export type CustomKind = "ring" | "msg";
export const CUSTOM_SUPPORTED = false;
export const CUSTOM_TONE_MAX = 3 * 1024 * 1024;
export const loadCustomTones = () => Promise.resolve();
export const customTone = (_k: CustomKind): { uri: string; name: string } | null => null;
export const pickCustomTone = async (_k: CustomKind): Promise<"ok" | "cancel" | "type" | "size" | "error"> => "error";
export const clearCustomTone = async (_k: CustomKind) => {};
