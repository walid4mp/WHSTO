/** فتح عارض القصص بمجموعة محددة (الأبرز، الأرشيف، قصة من المحادثة) عبر شاشة /story/view */
import { router } from "expo-router";
import type { StoryGroup } from "./model";

type Pending = { groups: StoryGroup[]; start: number; startStory?: number; onChanged?: () => void };
let pending: Pending | null = null;

export const viewerStore = {
  open(p: Pending) { pending = p; router.push("/story/view"); },
  take(): Pending | null { const p = pending; return p; },
  clear() { pending = null; },
};
