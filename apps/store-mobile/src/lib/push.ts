import type { Lang } from "@whsto/store-shared";
/** معاينة الويب: لا إشعارات هاتف. النسخة الحقيقية في push.native.ts */
export type PushState = "on" | "off" | "none";
export const pushState = async (): Promise<PushState> => "none";
export const enablePush = async (_lang: Lang): Promise<void> => { throw "push_off"; };
export const disablePush = async (): Promise<void> => {};
export const dropPush = async (): Promise<void> => {};
export const usePush = (_userId: string | undefined, _lang: Lang): void => {};
