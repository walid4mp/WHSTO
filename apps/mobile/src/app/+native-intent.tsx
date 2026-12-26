import { webPathToApp } from "../lib/webLinks";

/** روابط https://www.whsto.com/WHSTO.SOCIAL/… (Android App Links) تفتح الشاشة المقابلة في التطبيق */
export function redirectSystemPath({ path }: { path: string; initial: boolean }): string {
  try {
    return webPathToApp(path);
  } catch {
    return "/";
  }
}
