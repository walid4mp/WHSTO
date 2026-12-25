/**
 * واجهات الذكاء الاصطناعي في المراسلة — تجهيز فقط، دون أي مزوّد في هذه المرحلة.
 *
 * المزوّد المستقبلي يطبّق ChatAiProvider (كل دالة اختيارية: الميزة متاحة فقط إن طُبّقت)،
 * ثم يُسجَّل مرة واحدة عند تشغيل الخادم عبر setChatAiProvider. لا يحتاج نظام المراسلة إلى أي تعديل:
 * المسارات في modules/chatAi.ts تتحقق من العضوية والقفل وتبني السياق الآمن ثم تستدعي المزوّد.
 *
 * المزوّد لا يقرأ قاعدة البيانات أبداً؛ يستلم فقط ما يمرّره aiSafeMessages (نص مسموح بإرساله).
 */
export const CHAT_AI_FEATURES = ["summary", "smartReplies", "translate", "transcribe", "searchAssist", "extract"] as const;
export type ChatAiFeature = (typeof CHAT_AI_FEATURES)[number];

/** رسالة مسموح بتمريرها لمزوّد خارجي: نص فقط، بلا وسائط ولا مواقع ولا بيانات حساسة */
export type AiSafeMessage = {
  id: string;
  senderId: string;
  /** هل المرسل هو المستخدم الطالب نفسه (يساعد في الردود الذكية) */
  mine: boolean;
  createdAt: string;
  kind: string;
  text: string;
  replyToId: string | null;
  threadRootId: string | null;
};

export type ChatAiContext = {
  userId: string;
  conversationId: string;
  /** لغة واجهة المستخدم المطلوبة للنتيجة (ar | en | fr) */
  locale: string;
  /** من الأقدم إلى الأحدث */
  messages: AiSafeMessage[];
};

export type ChatAiTask = { text: string; messageId?: string; due?: string | null };
export type ChatAiHighlight = { text: string; messageId?: string };

export interface ChatAiProvider {
  /** معرّف ثابت للمزوّد (يظهر في /ai/chat/capabilities) */
  readonly id: string;
  /** ملخص المحادثة */
  summarize?(ctx: ChatAiContext): Promise<{ summary: string }>;
  /** ردود مقترحة قصيرة على آخر الرسائل — يختارها المستخدم ويرسلها بنفسه، لا تُرسل تلقائياً */
  suggestReplies?(ctx: ChatAiContext, opts: { max: number }): Promise<{ replies: string[] }>;
  /** ترجمة نص رسالة واحدة */
  translate?(input: { text: string; target: string; source?: string | null }): Promise<{ text: string; source?: string | null }>;
  /** تفريغ رسالة صوتية إلى نص */
  transcribe?(input: { audioUrl: string; mimeType: string | null; durationMs: number | null; locale: string }): Promise<{ text: string; language?: string | null }>;
  /** مساعدة البحث: يعيد معرّفات رسائل من السياق المُمرَّر فقط */
  searchAssist?(ctx: ChatAiContext, query: string): Promise<{ messageIds: string[] }>;
  /** استخراج المهام والمعلومات المهمة */
  extract?(ctx: ChatAiContext): Promise<{ tasks: ChatAiTask[]; highlights: ChatAiHighlight[] }>;
}

/** الدالة المقابلة لكل ميزة في واجهة المزوّد */
export const FEATURE_METHOD: Record<ChatAiFeature, keyof Omit<ChatAiProvider, "id">> = {
  summary: "summarize",
  smartReplies: "suggestReplies",
  translate: "translate",
  transcribe: "transcribe",
  searchAssist: "searchAssist",
  extract: "extract",
};
