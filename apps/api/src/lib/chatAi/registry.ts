/**
 * سجل مزوّد الذكاء الاصطناعي للمراسلة. لا يوجد مزوّد مسجّل في هذه المرحلة، لذا كل الميزات غير متاحة
 * وتعيد المسارات 503 ai_unavailable بصدق — لا ردود مصطنعة ولا نتائج ثابتة.
 */
import { CHAT_AI_FEATURES, FEATURE_METHOD, type ChatAiFeature, type ChatAiProvider } from "./types.js";

let provider: ChatAiProvider | null = null;

/** يُستدعى مرة واحدة عند التشغيل لربط مزوّد مستقبلي (أو null لإلغاء الربط) */
export function setChatAiProvider(p: ChatAiProvider | null) { provider = p; }
export function getChatAiProvider() { return provider; }

export function hasFeature(f: ChatAiFeature) {
  return !!provider && typeof provider[FEATURE_METHOD[f]] === "function";
}

export function chatAiCapabilities() {
  const features = Object.fromEntries(CHAT_AI_FEATURES.map((f) => [f, hasFeature(f)])) as Record<ChatAiFeature, boolean>;
  return { available: Object.values(features).some(Boolean), provider: provider?.id ?? null, features };
}
